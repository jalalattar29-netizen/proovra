/**
 * PRA-D-03 — the storage-location registry and its guards, without a network.
 *
 * Every refusal here happens in the client's initialize step, before a request
 * is built: the endpoints point at a closed loopback port, so a command that
 * reached the network would fail with a connection error instead.
 */
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  PutObjectRetentionCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { describe, expect, it } from "vitest";

import {
  StorageLocationError,
  buildLegacyR2ReadOnlyClient,
  installPrimaryLocationGuard,
  legacyR2Configured,
  readClientFor,
  resolveStorageLocation,
} from "../src/storage-locations.js";
import * as workerLocations from "../../worker/src/storage-locations.js";

const PROD = { PROOVRA_ENV: "production", NODE_ENV: "production", S3_BUCKET: "proovra-evidence-prod-eu" };
const LEGACY_ENV = {
  LEGACY_S3_ENDPOINT: "http://127.0.0.1:1",
  LEGACY_R2_ACCESS_KEY_ID: "legacy-key",
  LEGACY_R2_SECRET_ACCESS_KEY: "legacy-secret",
};

async function refusal(p: Promise<unknown>): Promise<StorageLocationError> {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(StorageLocationError);
  return err as StorageLocationError;
}

describe("PRA-D-03 storage-location registry", () => {
  it("resolves primary, legacy R2 and unknown buckets explicitly", () => {
    expect(resolveStorageLocation("proovra-evidence-prod-eu", PROD)).toMatchObject({ kind: "PRIMARY", writable: true });
    expect(resolveStorageLocation("proovra-prod-assets", PROD)).toMatchObject({
      kind: "LEGACY_R2_READ_ONLY",
      configured: false,
      writable: false,
    });
    expect(resolveStorageLocation("proovra-prod-assets", { ...PROD, ...LEGACY_ENV })).toMatchObject({ configured: true });
    // Deployed: an unregistered bucket is refused, never sent to the primary client.
    expect(resolveStorageLocation("somebody-elses-bucket", PROD)).toMatchObject({ kind: "UNKNOWN", writable: false });
    expect(resolveStorageLocation("somebody-elses-bucket", { NODE_ENV: "production" })).toMatchObject({ kind: "UNKNOWN" });
    expect(resolveStorageLocation("x", { ...PROD, S3_ADDITIONAL_PRIMARY_BUCKETS: "x, y" }).kind).toBe("PRIMARY");
    expect(resolveStorageLocation("old-r2", { ...PROD, LEGACY_R2_BUCKETS: "old-r2" }).kind).toBe("LEGACY_R2_READ_ONLY");
    // A local / test store hosts every bucket a suite creates.
    expect(resolveStorageLocation("any-test-bucket", { NODE_ENV: "test" }).kind).toBe("PRIMARY");
    // A primary bucket that happens to share the legacy name stays primary (CI's compose stack).
    expect(resolveStorageLocation("proovra-prod-assets", { ...PROD, S3_BUCKET: "proovra-prod-assets" }).kind).toBe("PRIMARY");
    // The worker mirror decides identically.
    for (const b of ["proovra-evidence-prod-eu", "proovra-prod-assets", "somebody-elses-bucket"]) {
      expect(workerLocations.resolveStorageLocation(b, PROD)).toEqual(resolveStorageLocation(b, PROD));
    }
  });

  it("legacy configuration needs credentials and a valid endpoint", () => {
    expect(legacyR2Configured({})).toBe(false);
    expect(legacyR2Configured({ LEGACY_R2_ACCOUNT_ID: "e".repeat(32) })).toBe(false);
    expect(legacyR2Configured({ LEGACY_R2_ACCOUNT_ID: "nope", LEGACY_R2_ACCESS_KEY_ID: "k", LEGACY_R2_SECRET_ACCESS_KEY: "s" })).toBe(false);
    expect(legacyR2Configured({ LEGACY_S3_ENDPOINT: "http://storage.example.com", LEGACY_R2_ACCESS_KEY_ID: "k", LEGACY_R2_SECRET_ACCESS_KEY: "s" })).toBe(false);
    expect(legacyR2Configured({ LEGACY_R2_ACCOUNT_ID: "e".repeat(32), LEGACY_R2_ACCESS_KEY_ID: "k", LEGACY_R2_SECRET_ACCESS_KEY: "s" })).toBe(true);
    expect(buildLegacyR2ReadOnlyClient({})).toBeNull();
  });

  it("the legacy client refuses every write, delete, copy and retention call — presigned PUT included", async () => {
    const legacy = buildLegacyR2ReadOnlyClient(LEGACY_ENV)!;
    const B = "proovra-prod-assets";
    for (const cmd of [
      new PutObjectCommand({ Bucket: B, Key: "k", Body: "x" }),
      new DeleteObjectCommand({ Bucket: B, Key: "k" }),
      new CopyObjectCommand({ Bucket: B, Key: "k2", CopySource: `${B}/k` }),
      new PutObjectRetentionCommand({ Bucket: B, Key: "k", Retention: { Mode: "GOVERNANCE", RetainUntilDate: new Date() } }),
    ]) {
      const e = await refusal(legacy.send(cmd as never));
      expect(e.diagnostic).toBe("READ_ONLY_LOCATION");
    }
    expect((await refusal(getSignedUrl(legacy, new PutObjectCommand({ Bucket: B, Key: "k" })))).diagnostic).toBe("READ_ONLY_LOCATION");
    // GET and LIST are let through to the network (here: a closed port), and presigning a GET works.
    const getErr = await legacy.send(new GetObjectCommand({ Bucket: B, Key: "k" })).catch((e: unknown) => e);
    expect(getErr).not.toBeInstanceOf(StorageLocationError);
    const listErr = await legacy.send(new ListObjectsV2Command({ Bucket: B })).catch((e: unknown) => e);
    expect(listErr).not.toBeInstanceOf(StorageLocationError);
    const url = await getSignedUrl(legacy, new GetObjectCommand({ Bucket: B, Key: "k", VersionId: "v-sealed" }));
    expect(url).toContain("127.0.0.1:1");
    expect(url).toContain("versionId=v-sealed");
  });

  it("the primary client refuses a legacy or unknown bucket before anything is sent", async () => {
    const env = { ...PROD };
    const primary = new S3Client({ endpoint: "http://127.0.0.1:1", region: "auto", forcePathStyle: true, credentials: { accessKeyId: "a", secretAccessKey: "b" } });
    installPrimaryLocationGuard(primary, () => env);
    expect((await refusal(primary.send(new DeleteObjectCommand({ Bucket: "proovra-prod-assets", Key: "k" })))).diagnostic).toBe("READ_ONLY_LOCATION");
    expect((await refusal(primary.send(new PutObjectCommand({ Bucket: "proovra-prod-assets", Key: "k", Body: "x" })))).diagnostic).toBe("READ_ONLY_LOCATION");
    // A copy whose SOURCE is legacy is refused too.
    expect(
      (await refusal(primary.send(new CopyObjectCommand({ Bucket: env.S3_BUCKET, Key: "k", CopySource: "proovra-prod-assets/k" })))).diagnostic,
    ).toBe("READ_ONLY_LOCATION");
    expect((await refusal(primary.send(new HeadObjectCommand({ Bucket: "proovra-prod-assets", Key: "k" })))).diagnostic).toBe("LOCATION_NOT_CONFIGURED");
    Object.assign(env, LEGACY_ENV);
    expect((await refusal(primary.send(new HeadObjectCommand({ Bucket: "proovra-prod-assets", Key: "k" })))).diagnostic).toBe("ROUTING_REQUIRED");
    expect((await refusal(primary.send(new GetObjectCommand({ Bucket: "somebody-elses-bucket", Key: "k" })))).diagnostic).toBe("UNKNOWN_LOCATION");
    // The primary bucket itself goes through (to a closed port here).
    const ok = await primary.send(new HeadObjectCommand({ Bucket: env.S3_BUCKET, Key: "k" })).catch((e: unknown) => e);
    expect(ok).not.toBeInstanceOf(StorageLocationError);
  });

  it("readClientFor routes reads and names why a location cannot be read", () => {
    const primary = new S3Client({ region: "auto" });
    expect(readClientFor("proovra-evidence-prod-eu", primary, "GetObjectCommand", PROD)).toBe(primary);
    expect(() => readClientFor("proovra-prod-assets", primary, "GetObjectCommand", PROD)).toThrow(/LOCATION_NOT_CONFIGURED/);
    expect(() => readClientFor("somebody-elses-bucket", primary, "GetObjectCommand", PROD)).toThrow(/UNKNOWN_LOCATION/);
    const legacy = readClientFor("proovra-prod-assets", primary, "GetObjectCommand", { ...PROD, ...LEGACY_ENV });
    expect(legacy).not.toBe(primary);
    // Cached per configuration.
    expect(readClientFor("proovra-prod-assets", primary, "GetObjectCommand", { ...PROD, ...LEGACY_ENV })).toBe(legacy);
  });
});
