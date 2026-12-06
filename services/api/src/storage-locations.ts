/**
 * PRA-D-03 — PROVIDER-AWARE STORAGE LOCATIONS (2026-12-06).
 *
 * WHAT WAS WRONG. Every `storage_bucket` a row records was resolved against ONE
 * global S3 client built from S3_ENDPOINT / S3_REGION. 93 production rows (15
 * live sealed records, 49 reports, 64 parts) name the bucket
 * `proovra-prod-assets`, which lives on Cloudflare R2, not on the AWS endpoint.
 * Every read of those rows answered NoSuchBucket, and the capture reaper retried
 * 11 unsealed drafts in that bucket every 30 minutes.
 *
 * WHAT THIS IS. A small, explicit registry of the storage locations this process
 * knows, and the client each one is read through:
 *
 *   PRIMARY              S3_BUCKET (and any S3_ADDITIONAL_PRIMARY_BUCKETS) on
 *                        the S3_* endpoint. Read and write, exactly as before.
 *   LEGACY_R2_READ_ONLY  LEGACY_R2_BUCKETS (default `proovra-prod-assets`) on
 *                        Cloudflare R2, through LEGACY_R2_* credentials. GET, HEAD
 *                        and LIST only: any other command is refused in code before
 *                        a request is built (installReadOnlyGuard), so nothing
 *                        can write, copy, tag, lock or delete there.
 *   UNKNOWN              any other bucket. Refused with UNKNOWN_LOCATION in every
 *                        deployed environment — never silently sent to the
 *                        primary client. Only an unambiguous development or
 *                        test process (a local store that hosts every bucket)
 *                        resolves it to the primary endpoint.
 *
 * No row is rewritten and no bucket name changes: the location is derived from
 * the bucket name the row already records.
 *
 * The primary client also carries a guard (installPrimaryLocationGuard): a
 * command that names a non-primary bucket is refused before it is sent, so a
 * caller that is not provider-aware (a destruction port, a tagging pass) fails
 * explicitly instead of asking the wrong provider.
 *
 * Mirrored in services/worker/src/storage-locations.ts (the storage modules are
 * mirrored the same way). Keep the two identical in behaviour.
 */
import { createHash } from "node:crypto";

import { S3Client, type S3ClientConfig } from "@aws-sdk/client-s3";
import { developmentSurfacesAllowed } from "@proovra/shared-runtime";

type Env = Record<string, string | undefined>;

/** The Cloudflare R2 bucket production used Feb–Mar 2026 (FINAL-VERIFY-7). */
export const DEFAULT_LEGACY_R2_BUCKETS: readonly string[] = ["proovra-prod-assets"];

export type StorageLocationKind = "PRIMARY" | "LEGACY_R2_READ_ONLY" | "UNKNOWN";

export type StorageLocation = {
  bucket: string;
  kind: StorageLocationKind;
  /** A client exists for it (primary: always; legacy: LEGACY_R2_* set). */
  configured: boolean;
  /** Writes, copies, retention, tagging and deletes may go there. */
  writable: boolean;
};

/**
 * Why an object is not readable, without any customer content. Operator-facing.
 *
 *   LOCATION_NOT_CONFIGURED    a known legacy location with no credentials.
 *   UNKNOWN_LOCATION           a bucket no registry entry names.
 *   READ_ONLY_LOCATION         a write/delete/copy aimed at a read-only location.
 *   ROUTING_REQUIRED           a legacy read sent through the primary client (a
 *                              caller that is not provider-aware).
 *   ACCESS_DENIED              the provider refused the credentials/bucket.
 *   OBJECT_OR_VERSION_MISSING  the key or the recorded version is gone.
 *   DIGEST_MISMATCH            the bytes read do not hash to the recorded SHA-256.
 *   TRANSIENT                  timeout, 5xx, throttling: retry.
 */
export type StorageDiagnostic =
  | "LOCATION_NOT_CONFIGURED"
  | "UNKNOWN_LOCATION"
  | "READ_ONLY_LOCATION"
  | "ROUTING_REQUIRED"
  | "ACCESS_DENIED"
  | "OBJECT_OR_VERSION_MISSING"
  | "DIGEST_MISMATCH"
  | "TRANSIENT";

/** Actionable, content-free operator text per diagnostic. */
export const STORAGE_DIAGNOSTIC_ACTIONS: Record<StorageDiagnostic, string> = {
  LOCATION_NOT_CONFIGURED:
    "The legacy R2 location is not configured: set LEGACY_R2_ACCOUNT_ID (or LEGACY_S3_ENDPOINT), LEGACY_R2_ACCESS_KEY_ID and LEGACY_R2_SECRET_ACCESS_KEY (a read-only token scoped to the bucket).",
  UNKNOWN_LOCATION:
    "The row names a bucket no storage location is registered for. Register it (S3_ADDITIONAL_PRIMARY_BUCKETS or LEGACY_R2_BUCKETS) only after confirming which provider holds it.",
  READ_ONLY_LOCATION: "The location is read-only: nothing may be written, copied or deleted there.",
  ROUTING_REQUIRED: "A legacy object was addressed through the primary client; the caller must resolve the bucket's location first.",
  ACCESS_DENIED: "The provider refused the configured credentials or bucket: check the token's scope and the bucket name.",
  OBJECT_OR_VERSION_MISSING: "The recorded key or version is not present at the location: run legacy-bucket-object-locator.",
  DIGEST_MISMATCH: "The stored bytes do not hash to the recorded SHA-256: treat as an integrity incident, never serve them.",
  TRANSIENT: "The store did not answer in time or answered with a server error: retry.",
};

/** A location refusal: raised before any request reaches a provider. */
export class StorageLocationError extends Error {
  readonly code = "STORAGE_LOCATION_UNAVAILABLE";
  constructor(
    readonly diagnostic: "LOCATION_NOT_CONFIGURED" | "UNKNOWN_LOCATION" | "READ_ONLY_LOCATION" | "ROUTING_REQUIRED",
    readonly locationKind: StorageLocationKind,
    readonly operation: string,
  ) {
    super(`STORAGE_${diagnostic}`);
    this.name = "StorageLocationError";
  }
}

export function isStorageLocationError(err: unknown): err is StorageLocationError {
  return err instanceof StorageLocationError || (err as { name?: unknown } | null)?.name === "StorageLocationError";
}

function list(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function primaryBuckets(env: Env = process.env): Set<string> {
  return new Set([...list(env.S3_BUCKET), ...list(env.S3_ADDITIONAL_PRIMARY_BUCKETS)]);
}

export function legacyR2Buckets(env: Env = process.env): Set<string> {
  const declared = list(env.LEGACY_R2_BUCKETS);
  return new Set(declared.length > 0 ? declared : DEFAULT_LEGACY_R2_BUCKETS);
}

/** The legacy endpoint: LEGACY_S3_ENDPOINT (https, or a loopback test store), else the R2 account endpoint. */
export function resolveLegacyEndpoint(env: Env): string {
  const explicit = env.LEGACY_S3_ENDPOINT?.trim();
  if (explicit) {
    const u = new URL(explicit);
    const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);
    if (u.protocol !== "https:" && !loopback) throw new Error("LEGACY_S3_ENDPOINT must be https");
    return explicit;
  }
  const account = env.LEGACY_R2_ACCOUNT_ID?.trim() ?? "";
  if (!/^[0-9a-f]{32}$/.test(account)) throw new Error("LEGACY_R2_ACCOUNT_ID must be the 32-hex Cloudflare account id");
  return `https://${account}.r2.cloudflarestorage.com`;
}

type LegacyConfig = { endpoint: string; accessKeyId: string; secretAccessKey: string };

function readLegacyConfig(env: Env): LegacyConfig | null {
  const accessKeyId = env.LEGACY_R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = env.LEGACY_R2_SECRET_ACCESS_KEY?.trim();
  if (!accessKeyId || !secretAccessKey) return null;
  try {
    return { endpoint: resolveLegacyEndpoint(env), accessKeyId, secretAccessKey };
  } catch {
    return null;
  }
}

export function legacyR2Configured(env: Env = process.env): boolean {
  return readLegacyConfig(env) !== null;
}

export function resolveStorageLocation(bucket: string, env: Env = process.env): StorageLocation {
  const b = bucket.trim();
  // An operator who made a bucket the primary one decided where it lives.
  if (primaryBuckets(env).has(b)) return { bucket: b, kind: "PRIMARY", configured: true, writable: true };
  if (legacyR2Buckets(env).has(b)) {
    return { bucket: b, kind: "LEGACY_R2_READ_ONLY", configured: legacyR2Configured(env), writable: false };
  }
  // A local or test store hosts every bucket the suite creates; nowhere else.
  if (developmentSurfacesAllowed(env)) return { bucket: b, kind: "PRIMARY", configured: true, writable: true };
  return { bucket: b, kind: "UNKNOWN", configured: false, writable: false };
}

/**
 * The only commands a read-only location accepts. Listing is read-only too; it
 * serves the admin diagnostic of preserved objects no row references.
 */
export const READ_ONLY_COMMANDS: ReadonlySet<string> = new Set([
  "GetObjectCommand",
  "HeadObjectCommand",
  "HeadBucketCommand",
  "ListObjectsV2Command",
]);

type Stackable = { middlewareStack: { add: (mw: never, opts: never) => void } };

/**
 * Refuse every command but GET / HEAD / LIST before a request is built — `send` and
 * presigning both run the initialize step, so a presigned PUT is refused too.
 */
export function installReadOnlyGuard(client: Stackable, locationKind: StorageLocationKind = "LEGACY_R2_READ_ONLY"): void {
  const mw = (next: (a: unknown) => Promise<unknown>, context: { commandName?: string }) => async (args: unknown) => {
    const name = context?.commandName ?? "";
    if (!READ_ONLY_COMMANDS.has(name)) throw new StorageLocationError("READ_ONLY_LOCATION", locationKind, name || "unknown");
    return next(args);
  };
  client.middlewareStack.add(mw as never, { step: "initialize", name: "proovraReadOnlyLocationGuard", priority: "high" } as never);
}

/** Bucket names a command addresses (its Bucket, and a copy's source bucket). */
function addressedBuckets(input: unknown): string[] {
  const i = (input ?? {}) as { Bucket?: unknown; CopySource?: unknown };
  const out: string[] = [];
  if (typeof i.Bucket === "string" && i.Bucket.trim()) out.push(i.Bucket.trim());
  if (typeof i.CopySource === "string" && i.CopySource.trim()) {
    const source = decodeURIComponent(i.CopySource.trim().replace(/^\/+/, ""));
    const bucket = source.split("/")[0];
    if (bucket) out.push(bucket);
  }
  return out;
}

/**
 * The primary client refuses a command that names any non-primary bucket: a
 * write to a legacy location is READ_ONLY_LOCATION, a legacy read that was not
 * routed is ROUTING_REQUIRED (or LOCATION_NOT_CONFIGURED), an unregistered
 * bucket is UNKNOWN_LOCATION. Nothing is sent.
 */
export function installPrimaryLocationGuard(client: Stackable, env: () => Env = () => process.env): void {
  const mw = (next: (a: unknown) => Promise<unknown>, context: { commandName?: string }) => async (args: unknown) => {
    const name = context?.commandName ?? "unknown";
    for (const bucket of addressedBuckets((args as { input?: unknown } | null)?.input)) {
      const loc = resolveStorageLocation(bucket, env());
      if (loc.kind === "PRIMARY") continue;
      if (loc.kind === "UNKNOWN") throw new StorageLocationError("UNKNOWN_LOCATION", loc.kind, name);
      if (!READ_ONLY_COMMANDS.has(name)) throw new StorageLocationError("READ_ONLY_LOCATION", loc.kind, name);
      throw new StorageLocationError(loc.configured ? "ROUTING_REQUIRED" : "LOCATION_NOT_CONFIGURED", loc.kind, name);
    }
    return next(args);
  };
  client.middlewareStack.add(mw as never, { step: "initialize", name: "proovraPrimaryLocationGuard", priority: "high" } as never);
}

/** A positive millisecond setting, or the default. */
function timeoutMs(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

/** A read-only client for the legacy R2 location, or null when it is not configured. */
export function buildLegacyR2ReadOnlyClient(env: Env = process.env): S3Client | null {
  const cfg = readLegacyConfig(env);
  if (!cfg) return null;
  const config: S3ClientConfig = {
    endpoint: cfg.endpoint,
    region: "auto",
    forcePathStyle: true,
    credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    requestHandler: {
      connectionTimeout: timeoutMs(env.S3_CONNECTION_TIMEOUT_MS, 5_000),
      requestTimeout: timeoutMs(env.S3_SOCKET_TIMEOUT_MS, 60_000),
      throwOnRequestTimeout: true,
    },
  };
  const client = new S3Client(config);
  installReadOnlyGuard(client);
  return client;
}

let legacyCache: { signature: string; client: S3Client } | null = null;

/** The process's legacy client, rebuilt only when its configuration changes. */
export function legacyR2ReadOnlyClient(env: Env = process.env): S3Client | null {
  const cfg = readLegacyConfig(env);
  if (!cfg) return null;
  const signature = createHash("sha256")
    .update(`${cfg.endpoint}\n${cfg.accessKeyId}\n${cfg.secretAccessKey}`)
    .digest("hex");
  if (legacyCache?.signature !== signature) {
    legacyCache = { signature, client: buildLegacyR2ReadOnlyClient(env)! };
  }
  return legacyCache.client;
}

/**
 * The client a READ of `bucket` goes through, or a StorageLocationError naming
 * why the location cannot be read. Writes never use this: they go through the
 * primary client, whose guard refuses any non-primary bucket.
 */
export function readClientFor(bucket: string, primary: S3Client, operation: string, env: Env = process.env): S3Client {
  const loc = resolveStorageLocation(bucket, env);
  if (loc.kind === "PRIMARY") return primary;
  if (loc.kind === "UNKNOWN") throw new StorageLocationError("UNKNOWN_LOCATION", loc.kind, operation);
  const legacy = legacyR2ReadOnlyClient(env);
  if (!legacy) throw new StorageLocationError("LOCATION_NOT_CONFIGURED", loc.kind, operation);
  return legacy;
}
