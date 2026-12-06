import { ARCHIVE_TIER_OBJECT_TAG } from "@proovra/shared";
import {
  S3Client,
  PutObjectCommand,
  HeadObjectCommand,
  HeadBucketCommand,
  GetObjectCommand,
  GetObjectLockConfigurationCommand,
  PutObjectRetentionCommand,
  CopyObjectCommand,
  GetObjectTaggingCommand,
  PutObjectTaggingCommand,
  RestoreObjectCommand,
  type ObjectLockMode,
  type S3ClientConfig,
  type StorageClass,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { createHash } from "node:crypto";
import { newObjectLock } from "@proovra/shared-runtime";
// PRA-D-03 — each bucket is read through the provider that holds it.
import {
  STORAGE_DIAGNOSTIC_ACTIONS,
  StorageLocationError,
  installPrimaryLocationGuard,
  isStorageLocationError,
  readClientFor,
  resolveStorageLocation,
  type StorageDiagnostic,
} from "./storage-locations.js";

export {
  STORAGE_DIAGNOSTIC_ACTIONS,
  StorageLocationError,
  isStorageLocationError,
  resolveStorageLocation,
  type StorageDiagnostic,
};
// Phase O1.4 — bounded S3 spans. Attributes carry the bucket name +
// bounded key prefix (first 64 chars). NEVER the signed URL, body
// bytes, or credentials.
import {
  PROOVRA_SPAN_NAMES,
  withProovraSpan,
} from "./observability/otel.js";

function boundedKeyAttr(key: string): string {
  return key.length > 64 ? key.slice(0, 64) + "…" : key;
}

function must(name: string): string {
  const v = process.env[name];
  if (!v || !v.trim()) throw new Error(`${name} is not set`);
  return v.trim();
}

function clean(v: string | undefined | null): string | null {
  if (typeof v !== "string") return v ?? null;
  const t = v.trim();
  return t ? t : null;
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

function normBaseUrl(url: string): string {
  return url.replace(/\/+$/, "");
}

function isProbablyS3ApiEndpoint(url: string): boolean {
  const u = url.toLowerCase();
  return (
    u.includes(".r2.cloudflarestorage.com") ||
    u.includes("amazonaws.com") ||
    u.includes("storage.googleapis.com")
  );
}

/**
 * IMPORTANT:
 * S3_PUBLIC_BASE_URL must be a real public serving domain (custom domain / CDN),
 * not the raw S3 API endpoint.
 */
export function getPublicBaseUrl(): string | null {
  const base = clean(process.env.S3_PUBLIC_BASE_URL);
  if (!base) return null;

  const assumePublic = process.env.S3_PUBLIC_ASSUME_PUBLIC === "true";
  const normalized = normBaseUrl(base);

  if (!assumePublic && isProbablyS3ApiEndpoint(normalized)) {
    return null;
  }

  return normalized;
}

function normalizeContentType(contentType: string): string {
  const trimmed = contentType.trim().toLowerCase();

  if (!trimmed) return "application/octet-stream";
  if (trimmed.length > 128) return "application/octet-stream";
  if (/[\r\n]/.test(trimmed)) return "application/octet-stream";
  if (!/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(trimmed)) {
    return "application/octet-stream";
  }

  return trimmed;
}

function normalizeBase64Value(value?: string | null): string | undefined {
  const raw = clean(value);
  if (!raw) return undefined;
  if (raw.length > 128) return undefined;
  if (/[\r\n]/.test(raw)) return undefined;
  if (!/^[A-Za-z0-9+/=]+$/.test(raw)) return undefined;
  return raw;
}

function normalizeChecksumSha256Base64(
  value?: string | null
): string | undefined {
  return normalizeBase64Value(value);
}

function normalizeContentMd5Base64(
  value?: string | null
): string | undefined {
  return normalizeBase64Value(value);
}

function normalizeMetadata(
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

function normalizeTagging(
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

function isObjectLockEnabled(): boolean {
  return clean(process.env.S3_OBJECT_LOCK_ENABLED)?.toLowerCase() === "true";
}

/**
 * WHY THERE IS NO `legalHold` HERE ANY MORE (2026-08-24).
 *
 * This function used to return a `legalHold` read straight from
 * `S3_OBJECT_LOCK_LEGAL_HOLD`, and every ordinary upload and retention call
 * spread it into the S3 request. Two things were wrong with that, and the
 * second is the serious one.
 *
 * FIRST: the variable is set to `OFF` in production, and `"OFF"` is a truthy
 * string. So the guard `if (objectLock.legalHold)` passed, and PROOVRA
 * actively stamped `LegalHold=OFF` on every finalized object and part — a
 * write nobody asked for, expressing a decision the application had not made.
 *
 * SECOND: the variable reads like an opt-out and behaves like an opt-in. An
 * operator setting it to `ON` — a one-character change that looks like
 * "enable the legal-hold feature" — would have placed a NATIVE S3 legal hold on
 * every newly finalized object. On this platform's COMPLIANCE bucket that hold
 * is not releasable by any code that exists: PROOVRA persists no S3 VersionId,
 * has no GetObjectLegalHold, and has no release path. The result would be
 * permanently unreleasable objects, and no account — including root — can
 * clear a COMPLIANCE-mode legal hold it cannot address by version.
 *
 * Native legal hold is a real and worthwhile future capability. It needs
 * durable version tracking, a per-version apply/release saga, propagation to
 * artifacts created after placement, and drift reconciliation. None of that is
 * a default on an upload helper, so the capability is removed from this path
 * entirely rather than left behind a variable. When it is built it will arrive
 * as an explicit, saga-owned operation.
 *
 * RETENTION IS UNTOUCHED. `mode` and `retainUntilDate` still come from
 * `S3_OBJECT_LOCK_MODE` and `S3_OBJECT_LOCK_RETAIN_DAYS` and are still applied
 * to every object exactly as before. Only the legal-hold stamp is gone.
 */
function readObjectLockDefaults(): {
  mode?: ObjectLockMode;
  retainUntilDate?: Date;
} {
  // THE EIGHT-YEAR CONTRACT (2026-10-15): one resolver owns mode and
  // duration for every writer (`@proovra/shared-runtime` object-retention).
  const lock = newObjectLock();
  if (!lock) return {};
  return { mode: lock.mode as ObjectLockMode, retainUntilDate: lock.retainUntil };
}

function readPresignExpirySeconds(explicit?: number): number {
  const fallbackRaw = clean(process.env.S3_PRESIGN_EXPIRES_SECONDS);
  const fallbackParsed = fallbackRaw ? Number.parseInt(fallbackRaw, 10) : 600;
  const base = explicit ?? fallbackParsed;

  if (!Number.isFinite(base)) return 600;
  if (base < 60) return 60;
  if (base > 900) return 900;

  return base;
}

function sha256Base64(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("base64");
}

function md5Base64(buffer: Buffer): string {
  return createHash("md5").update(buffer).digest("base64");
}

function buildS3ClientConfig(): S3ClientConfig {
  const endpoint = clean(process.env.S3_ENDPOINT);
  requireTls(endpoint);

  const forcePathStyleRaw = clean(process.env.S3_FORCE_PATH_STYLE)?.toLowerCase();

  const config: S3ClientConfig = {
    region: clean(process.env.S3_REGION) ?? "eu-central-1",
    credentials: {
      accessKeyId: must("S3_ACCESS_KEY"),
      secretAccessKey: must("S3_SECRET_KEY"),
    },
    forcePathStyle:
      forcePathStyleRaw === "true"
        ? true
        : forcePathStyleRaw === "false"
          ? false
          : Boolean(endpoint),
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
 * PRA-D-03 — the primary client serves the primary location only. A command
 * naming a legacy (read-only) or unregistered bucket is refused before it is
 * sent: never silently asked of the wrong provider.
 */
installPrimaryLocationGuard(s3);

/** The client a READ of this bucket goes through (primary, or the read-only legacy one). */
function readClient(bucket: string, operation: string): S3Client {
  return readClientFor(bucket, s3, operation);
}

export async function presignPutObject(params: {
  bucket: string;
  key: string;
  contentType: string;
  checksumSha256Base64?: string | null;
  contentMd5Base64?: string | null;
  expiresInSeconds?: number;
  /**
   * The size the client declared. Signed into the URL, so the store refuses any
   * other length before keeping a byte (INGEST-001).
   */
  contentLength?: number | null;
}) {
  const bucket = clean(params.bucket);
  const key = clean(params.key);

  if (!bucket || !key) {
    throw new Error("presignPutObject: bucket/key are required");
  }

  const normalizedContentType = normalizeContentType(params.contentType);
  const normalizedChecksum = normalizeChecksumSha256Base64(
    params.checksumSha256Base64
  );
  const normalizedContentMd5 = normalizeContentMd5Base64(
    params.contentMd5Base64
  );

  /*
   * IN-FLIGHT BYTES ARE NOT LOCKED (INGEST-001). A presigned upload is not
   * evidence yet. Locking it at PUT kept refused, abandoned and replaced uploads
   * for eight years with no record, no billing and no way to remove them. The
   * record's retention is applied to the exact sealed version when it seals
   * (applyRetentionOrThrow), so everything that became evidence is locked, and
   * the reaper can remove what never did. A bucket-level default retention would
   * still apply to these objects; that is a deployment setting.
   */
  const declaredLength =
    typeof params.contentLength === "number" && Number.isSafeInteger(params.contentLength) && params.contentLength >= 0
      ? params.contentLength
      : null;
  const cmd = new PutObjectCommand({
    Bucket: bucket,
    Key: key,
    ContentType: normalizedContentType,
    ...(normalizedChecksum ? { ChecksumSHA256: normalizedChecksum } : {}),
    ...(normalizedContentMd5 ? { ContentMD5: normalizedContentMd5 } : {}),
    ...(declaredLength !== null ? { ContentLength: declaredLength } : {}),
  });

  const signableHeaders = new Set<string>(["content-type"]);
  const unhoistableHeaders = new Set<string>();

  if (declaredLength !== null) {
    signableHeaders.add("content-length");
    unhoistableHeaders.add("content-length");
  }

  if (normalizedChecksum) {
    unhoistableHeaders.add("x-amz-checksum-sha256");
  }

  if (normalizedContentMd5) {
    unhoistableHeaders.add("content-md5");
  }

  return getSignedUrl(s3, cmd, {
    expiresIn: readPresignExpirySeconds(params.expiresInSeconds),
    signableHeaders,
    ...(unhoistableHeaders.size > 0 ? { unhoistableHeaders } : {}),
  });
}

export async function presignGetObject(params: {
  bucket: string;
  key: string;
  expiresInSeconds?: number;
  /**
   * EVIDENCE OUTPUT LIFECYCLE (2026-09-29). The exact object version the
   * artifact row recorded. When present the URL can only ever return THOSE
   * bytes — not whatever a later write left "latest at key".
   */
  versionId?: string | null;
  /**
   * F-36 (independent forward audit) — response header overrides the URL is
   * signed with (presignedOriginalResponseHeaders): active content is served
   * as a download, never rendered on the storage origin.
   */
  responseContentDisposition?: string | null;
  responseContentType?: string | null;
  /**
   * Caveat 4 (2026-11-20) — the Cache-Control the storage response carries,
   * signed into the URL, for content a browser must not keep once the link
   * has lapsed (an unredacted page preview).
   */
  responseCacheControl?: string | null;
}) {
  const bucket = clean(params.bucket);
  const key = clean(params.key);

  if (!bucket || !key) {
    throw new Error("presignGetObject: bucket/key are required");
  }

  const versionId = clean(params.versionId ?? null);
  const cmd = new GetObjectCommand({
    Bucket: bucket,
    Key: key,
    ...(versionId ? { VersionId: versionId } : {}),
    ...(params.responseContentDisposition ? { ResponseContentDisposition: params.responseContentDisposition } : {}),
    ...(params.responseContentType ? { ResponseContentType: params.responseContentType } : {}),
    ...(params.responseCacheControl ? { ResponseCacheControl: params.responseCacheControl } : {}),
  });

  // PRA-D-03 — signed by the provider that holds the bucket (a legacy object's
  // URL names the legacy endpoint, still pinned to the recorded version).
  return getSignedUrl(readClient(bucket, "GetObjectCommand"), cmd, {
    expiresIn: readPresignExpirySeconds(params.expiresInSeconds),
  });
}

/**
 * PRA-D-03 — for a LISTING that offers one link per stored object:
 * `presignGetObject(...).catch(nullWhenLocationUnreadable)`. A location that
 * cannot be read (legacy store not configured, unregistered bucket) yields null
 * — no link — instead of failing the whole page; the object stays visibly
 * unavailable and the admin "unreachable storage" cohort counts it. Any other
 * failure still throws. A download route keeps presignGetObject behind
 * guardStoredArtifact, which answers the classified failure.
 */
export function nullWhenLocationUnreadable(err: unknown): null {
  if (isStorageLocationError(err)) return null;
  throw err;
}

export async function putObjectBuffer(params: {
  bucket: string;
  key: string;
  body: Buffer;
  contentType: string;
  metadata?: Record<string, string | null | undefined>;
  tags?: Record<string, string | null | undefined>;
  immutable?: boolean;
}) {
  const bucket = clean(params.bucket);
  const key = clean(params.key);

  if (!bucket || !key) {
    throw new Error("putObjectBuffer: bucket/key are required");
  }

  if (!Buffer.isBuffer(params.body) || params.body.length <= 0) {
    throw new Error("putObjectBuffer: body must be a non-empty Buffer");
  }

  const metadata = normalizeMetadata(params.metadata);
  const tagging = normalizeTagging(params.tags);
  const objectLock =
    params.immutable && isObjectLockEnabled() ? readObjectLockDefaults() : {};
  const checksumSha256Base64 = sha256Base64(params.body);
  const contentMd5Base64 = md5Base64(params.body);

  // Phase O1.4 — bounded S3 PUT span.
  await withProovraSpan(
    PROOVRA_SPAN_NAMES.S3_PUT_OBJECT,
    {
      "proovra.bucket": bucket,
      "proovra.s3.key_prefix": boundedKeyAttr(key),
      "proovra.operation": "put_object",
      "proovra.size_bytes": params.body.length,
      "proovra.immutable": Boolean(params.immutable),
    },
    async () => {
      await s3.send(
        new PutObjectCommand({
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
        }),
      );
    },
  );
}

/**
 * Apply Object Lock RETENTION to one object.
 *
 * The `legalHold` parameter and its `PutObjectLegalHoldCommand` call were
 * removed on 2026-08-24. A retention helper that can also place a legal hold is
 * a loaded gun: the only caller passed the value straight from an environment
 * variable, so a config edit could place unreleasable native holds with no
 * application lifecycle behind them. Native legal hold returns as an explicit
 * saga-owned operation or not at all.
 */
export async function applyObjectRetention(params: {
  bucket: string;
  key: string;
  /**
   * ET-SM-03 — the version to lock. Retention on a versioned bucket applies to
   * ONE version; without it S3 locks whatever is latest at the key, which is
   * not necessarily the version the record was sealed at.
   */
  versionId?: string | null;
  mode?: ObjectLockMode;
  retainUntilDate?: Date;
  bypassGovernance?: boolean;
}) {
  const bucket = clean(params.bucket);
  const key = clean(params.key);

  if (!bucket || !key) {
    throw new Error("applyObjectRetention: bucket/key are required");
  }

  if (!isObjectLockEnabled()) {
    return {
      applied: false,
      reason: "object_lock_disabled",
    };
  }

  // Object Lock is switched on but the mode / retain-days defaults are missing
  // or invalid: nothing can be written, so nothing was applied. Reporting
  // `applied: true` here claimed a retention that no command ever set.
  if (!params.mode || !params.retainUntilDate) {
    return {
      applied: false,
      reason: "object_lock_defaults_incomplete",
    };
  }

  await s3.send(
    new PutObjectRetentionCommand({
      Bucket: bucket,
      Key: key,
      ...(clean(params.versionId ?? null) ? { VersionId: clean(params.versionId ?? null)! } : {}),
      Retention: {
        Mode: params.mode,
        RetainUntilDate: params.retainUntilDate,
      },
      ...(params.bypassGovernance ? { BypassGovernanceRetention: true } : {}),
    })
  );

  return {
    applied: true,
  };
}

export async function applyDefaultObjectRetention(params: {
  bucket: string;
  key: string;
  versionId?: string | null;
  bypassGovernance?: boolean;
}) {
  const defaults = readObjectLockDefaults();

  return applyObjectRetention({
    bucket: params.bucket,
    key: params.key,
    versionId: params.versionId ?? null,
    mode: defaults.mode,
    retainUntilDate: defaults.retainUntilDate,
    bypassGovernance: params.bypassGovernance,
  });
}

export async function headObject(params: {
  bucket: string;
  key: string;
  /** ET-SM-03 — describe this version (the sealed one), not the latest. */
  versionId?: string | null;
  /**
   * Ask the store for the object's recorded SHA-256 (ChecksumMode ENABLED).
   * Opt-in: the default HEAD is unchanged for every existing caller.
   */
  withChecksum?: boolean;
  /** Abandons the request (a store that accepts but never answers). */
  abortSignal?: AbortSignal;
}) {
  const bucket = clean(params.bucket);
  const key = clean(params.key);

  if (!bucket || !key) {
    throw new Error("headObject: bucket/key are required");
  }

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
          ...(clean(params.versionId ?? null) ? { VersionId: clean(params.versionId ?? null)! } : {}),
          ...(params.withChecksum ? { ChecksumMode: "ENABLED" as const } : {}),
        }),
        params.abortSignal ? { abortSignal: params.abortSignal } : undefined,
      );

      return {
        sizeBytes: res.ContentLength ?? null,
        /** The version this HEAD described (versioned stores); null otherwise. */
        versionId: res.VersionId ?? null,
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

// ===========================================================================
// AUD-011 — THE ONE STORAGE-FAILURE CLASSIFIER.
//
// Every download route caught ANY HEAD failure and answered 410 "file
// unavailable"; the recovery assessment and its CLI graded a failure by a
// message substring. A throttled, unreachable or mis-credentialed store was
// therefore reported as a MISSING artifact — an integrity statement about
// evidence output made from a transport error. Routes and the assessment now
// classify by the SDK's HTTP status and error name, here, once:
//
//   NOT_FOUND      the recorded version (or the key) is gone: 404 / NoSuchKey /
//                  NoSuchVersion, or 405 (the recorded version is a delete
//                  marker). Confirmed against the bucket: a HEAD on a missing
//                  BUCKET is also a bodiless 404, and that is configuration.
//   ACCESS_DENIED  the store refused us, or we addressed it wrongly: 401/403,
//                  bad credentials or signature, a missing bucket, 400/301
//                  (malformed version id, wrong region). Never "missing";
//                  an operator alert.
//   TRANSIENT      everything else: 5xx, 429/SlowDown, timeouts, a refused or
//                  reset connection, an unknown failure. Retry; never "missing".
// ===========================================================================

export type StorageFailureClass = "NOT_FOUND" | "ACCESS_DENIED" | "TRANSIENT";

/** A storage read failure already classified (bucket existence included). */
export class StorageReadError extends Error {
  constructor(
    readonly storageClass: StorageFailureClass,
    readonly httpStatusCode: number | null,
    /** PRA-D-03 — the finer, content-free reason (configuration vs provider vs missing). */
    readonly diagnostic: StorageDiagnostic = diagnosticForClass(storageClass),
  ) {
    super(`STORAGE_${storageClass}`);
    this.name = "StorageReadError";
  }
}

const ACCESS_DENIED_NAMES = new Set([
  "AccessDenied",
  "Forbidden",
  "InvalidAccessKeyId",
  "SignatureDoesNotMatch",
  "AllAccessDisabled",
  "AccountProblem",
  "InvalidToken",
  "ExpiredToken",
  "TokenRefreshRequired",
  "NoSuchBucket",
  "PermanentRedirect",
  "AuthorizationHeaderMalformed",
  "InvalidArgument",
  "InvalidRequest",
  "InvalidBucketName",
]);
const NOT_FOUND_NAMES = new Set(["NotFound", "NoSuchKey", "NoSuchVersion", "MethodNotAllowed"]);

function diagnosticForClass(cls: StorageFailureClass): StorageDiagnostic {
  return cls === "NOT_FOUND" ? "OBJECT_OR_VERSION_MISSING" : cls;
}

export function classifyStorageFailure(err: unknown): StorageFailureClass {
  if (err instanceof StorageReadError) return err.storageClass;
  // PRA-D-03 — an unconfigured, unknown or read-only location is configuration:
  // an operator alert, never "missing" and never retried as transient.
  if (isStorageLocationError(err)) return "ACCESS_DENIED";
  const e = (err ?? {}) as { name?: unknown; Code?: unknown; $metadata?: { httpStatusCode?: unknown } };
  const status = typeof e.$metadata?.httpStatusCode === "number" ? e.$metadata.httpStatusCode : null;
  const name = typeof e.name === "string" ? e.name : typeof e.Code === "string" ? e.Code : "";
  if (ACCESS_DENIED_NAMES.has(name)) return "ACCESS_DENIED";
  if (NOT_FOUND_NAMES.has(name) || status === 404 || status === 405) return "NOT_FOUND";
  if (status === 401 || status === 403 || status === 400 || status === 301) return "ACCESS_DENIED";
  return "TRANSIENT";
}

/**
 * PRA-D-03 — the actionable reason a read failed, distinguishing a location
 * that is not configured / not registered from a provider refusal, a missing
 * object or version, and a transient failure. Never carries content.
 */
export function diagnoseStorageFailure(err: unknown): StorageDiagnostic {
  if (isStorageLocationError(err)) return (err as StorageLocationError).diagnostic;
  if (err instanceof StorageReadError) return err.diagnostic;
  return diagnosticForClass(classifyStorageFailure(err));
}

const BUCKET_CHECK_TTL_MS = 60_000;
const bucketChecks = new Map<string, { at: number; answer: StorageFailureClass | "PRESENT" }>();

/** Does the bucket exist and answer us? Cached briefly; a HEAD 404 means "bucket missing". */
async function bucketAnswer(bucket: string): Promise<StorageFailureClass | "PRESENT"> {
  const hit = bucketChecks.get(bucket);
  if (hit && Date.now() - hit.at < BUCKET_CHECK_TTL_MS) return hit.answer;
  let answer: StorageFailureClass | "PRESENT";
  try {
    await readClient(bucket, "HeadBucketCommand").send(new HeadBucketCommand({ Bucket: bucket }));
    answer = "PRESENT";
  } catch (err) {
    const cls = classifyStorageFailure(err);
    // A missing bucket is configuration, not a missing object.
    answer = cls === "NOT_FOUND" ? "ACCESS_DENIED" : cls;
  }
  if (answer !== "TRANSIENT") bucketChecks.set(bucket, { at: Date.now(), answer });
  return answer;
}

/**
 * HEAD the RECORDED version (by key only for a legacy row with none) and throw
 * a classified StorageReadError on failure. A not-found is confirmed against
 * the bucket before it is believed.
 */
export async function headRecordedObject(params: {
  bucket: string;
  key: string;
  versionId?: string | null;
  withChecksum?: boolean;
  abortSignal?: AbortSignal;
}): Promise<Awaited<ReturnType<typeof headObject>>> {
  try {
    return await headObject(params);
  } catch (err) {
    const status = (err as { $metadata?: { httpStatusCode?: number } } | null)?.$metadata?.httpStatusCode ?? null;
    let cls = classifyStorageFailure(err);
    let diagnostic = diagnoseStorageFailure(err);
    if (cls === "NOT_FOUND") {
      const bucket = await bucketAnswer(params.bucket);
      if (bucket !== "PRESENT") {
        cls = bucket;
        diagnostic = diagnosticForClass(bucket);
      }
    }
    throw new StorageReadError(cls, status, diagnostic);
  }
}

export type StoredObjectProbe =
  | { state: "PRESENT"; sizeBytes: number | null }
  | { state: StorageFailureClass; diagnostic?: StorageDiagnostic };

/**
 * How long a route or read model waits for the store before answering
 * TRANSIENT. A store that accepts connections but never answers (a paused or
 * overloaded endpoint) would otherwise hang the request — the SDK sets no
 * request timeout of its own.
 */
export const STORED_OBJECT_PROBE_TIMEOUT_MS = 5_000;

/** The non-throwing, time-bounded form of headRecordedObject, for routes and read models. */
export async function probeStoredObject(params: {
  bucket: string;
  key: string;
  versionId?: string | null;
  timeoutMs?: number;
}): Promise<StoredObjectProbe> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? STORED_OBJECT_PROBE_TIMEOUT_MS);
  try {
    const head = await headRecordedObject({
      bucket: params.bucket,
      key: params.key,
      versionId: params.versionId,
      abortSignal: controller.signal,
    });
    return { state: "PRESENT", sizeBytes: head.sizeBytes };
  } catch (err) {
    // An abandoned request is the store not answering: never "missing".
    if (controller.signal.aborted) return { state: "TRANSIENT", diagnostic: "TRANSIENT" };
    return { state: classifyStorageFailure(err), diagnostic: diagnoseStorageFailure(err) };
  } finally {
    clearTimeout(timer);
  }
}

export async function getObjectStream(params: {
  bucket: string;
  key: string;
  /** Read exactly this recorded version when the row carries one. */
  versionId?: string | null;
}): Promise<NodeJS.ReadableStream> {
  const bucket = clean(params.bucket);
  const key = clean(params.key);
  const versionId = clean(params.versionId ?? null);

  if (!bucket || !key) {
    throw new Error("getObjectStream: bucket/key are required");
  }

  // Phase O1.4 — bounded S3 GET span.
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
      return res.Body as unknown as NodeJS.ReadableStream;
    },
  );
}

export async function getObjectRange(params: {
  bucket: string;
  key: string;
  range: string;
  /** Read this version (an issued artifact's sealed one), not the latest. */
  versionId?: string | null;
}): Promise<Buffer> {
  const bucket = clean(params.bucket);
  const key = clean(params.key);

  if (!bucket || !key || !params.range) {
    throw new Error("getObjectRange: bucket/key/range are required");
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
  return streamToBuffer(res.Body as unknown as NodeJS.ReadableStream);
}

async function streamToBuffer(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];

  for await (const chunk of stream) {
    if (typeof chunk === "string") {
      chunks.push(Buffer.from(chunk));
    } else if (Buffer.isBuffer(chunk)) {
      chunks.push(chunk);
    } else {
      chunks.push(Buffer.from(chunk));
    }
  }

  return Buffer.concat(chunks);
}

/**
 * Object Lock startup verification (Phase C #1).
 *
 * When S3_OBJECT_LOCK_ENABLED=true the code path that completes evidence
 * appends EVIDENCE_LOCKED custody events. We must NOT enter that code path
 * if the configured bucket cannot actually accept retention writes — the
 * EVIDENCE_LOCKED event would still be gated by Phase A's truth check
 * (anyApplied + headObject), but operators deserve a loud failure at startup
 * rather than silent per-record downgrades.
 *
 * Returns:
 *   { mode: "verified", configured: { ... } } — bucket has Object Lock and
 *     a default retention or "no default" but Object Lock is enabled.
 *   { mode: "claimed-but-unsupported", reason } — env says enabled, bucket
 *     does not support Object Lock. In production the caller should refuse
 *     to start; in dev it should log loudly and downgrade claims.
 *   { mode: "disabled" } — env did not opt in; nothing to verify.
 *   { mode: "skipped", reason } — verification could not run (e.g., probe
 *     S3 client mis-configured); caller decides policy.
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

    // S3 returns ObjectLockConfigurationNotFoundError when the bucket exists
    // but Object Lock was never enabled at bucket creation time.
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

// -----------------------------------------------------------------------------
// Phase 4B — Archive tier storage-class transitions.
// -----------------------------------------------------------------------------

/** Change an S3 object's storage class in-place via CopyObject. */
export async function copyObjectStorageClass(params: {
  bucket: string;
  key: string;
  storageClass: string;
  /**
   * ET-SM-03 — copy FROM the sealed version. Without it the copy read whatever
   * was latest at the key, so the archived bytes were not necessarily the ones
   * the record's signature covers.
   */
  sourceVersionId?: string | null;
}): Promise<void> {
  const sourceVersionId = clean(params.sourceVersionId ?? null);
  await s3.send(
    new CopyObjectCommand({
      Bucket: params.bucket,
      Key: params.key,
      CopySource: `${params.bucket}/${params.key}${sourceVersionId ? `?versionId=${encodeURIComponent(sourceVersionId)}` : ""}`,
      StorageClass: params.storageClass as StorageClass,
      MetadataDirective: "COPY",
    })
  );
}

/**
 * GOV-016 — record a tier on one exact object version, keeping its other tags.
 * Under Object Lock on a versioned bucket a same-key copy writes a NEW current
 * version: it saves nothing and leaves the record newer than what was signed.
 */
export async function tagObjectVersionTier(params: {
  bucket: string;
  key: string;
  versionId: string;
  tier: string;
}): Promise<void> {
  const existing = await s3.send(
    new GetObjectTaggingCommand({ Bucket: params.bucket, Key: params.key, VersionId: params.versionId }),
  );
  await s3.send(
    new PutObjectTaggingCommand({
      Bucket: params.bucket,
      Key: params.key,
      VersionId: params.versionId,
      Tagging: {
        TagSet: [
          ...(existing.TagSet ?? []).filter((t) => t.Key !== ARCHIVE_TIER_OBJECT_TAG),
          { Key: ARCHIVE_TIER_OBJECT_TAG, Value: params.tier },
        ],
      },
    }),
  );
}

/**
 * Initiate a Glacier restore for a COLD/DEEP_ARCHIVE object. Pass the sealed
 * version: on a versioned bucket the key alone names the current version, which
 * is not the sealed one once anything newer was written (GOV-016).
 */
export async function restoreObject(params: {
  bucket: string;
  key: string;
  versionId?: string | null;
  days?: number;
}): Promise<void> {
  await s3.send(
    new RestoreObjectCommand({
      Bucket: params.bucket,
      Key: params.key,
      ...(params.versionId ? { VersionId: params.versionId } : {}),
      RestoreRequest: { Days: params.days ?? 7, GlacierJobParameters: { Tier: "Standard" } },
    })
  );
}

/** Return the current storage class of an S3 object, or null if unknown. */
export async function headObjectStorageClass(params: {
  bucket: string;
  key: string;
  versionId?: string | null;
}): Promise<string | null> {
  try {
    const res = await readClient(params.bucket, "HeadObjectCommand").send(
      new HeadObjectCommand({
        Bucket: params.bucket,
        Key: params.key,
        ...(params.versionId ? { VersionId: params.versionId } : {}),
      })
    );
    return res.StorageClass ?? "STANDARD";
  } catch {
    return null;
  }
}

// RETIRED 2026-09-29 (EVIDENCE OUTPUT LIFECYCLE): the key-level `deleteObject`.
// On a versioned (Object Lock) bucket a delete by key writes a delete marker
// and leaves every version in place. Destruction deletes each object VERSION
// through the shared version-aware port (services/evidence/destruction-storage-port.ts);
// nothing may delete by key.