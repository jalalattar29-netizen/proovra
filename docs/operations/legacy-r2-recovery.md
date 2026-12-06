# Legacy R2 bucket — read access now, a verified copy only if ever needed

PRA-D-03, 2026-12-06. Covers the Cloudflare R2 bucket `proovra-prod-assets`.
Production used it from February to March 2026. It is account `e88f77cf…`, and
on 2026-11-21 it held 185 objects:

- `evidence/<id>/original` 45
- `evidence/<id>/parts/<n>` 64
- `reports/<id>/v1.pdf` 49
- `verification/<id>/package.zip` 26

93 database rows still point at it:

- 15 live sealed records;
- 49 reports;
- 64 `evidence_parts` rows;
- 30 unsealed, soft-deleted drafts;
- 0 packages, 0 derived assets and 0 legal holds.

The 26 package objects are therefore not referenced by any row. Nothing reads them
by guessing keys: every read path takes the bucket, key and version from a recorded row.

## What is implemented: provider-aware, READ-ONLY access

`services/{api,worker}/src/storage-locations.ts` resolves every bucket that a row
records to a location. Nothing is rewritten.

| Location | Buckets | Client | Allowed |
|---|---|---|---|
| PRIMARY | `S3_BUCKET`, `S3_ADDITIONAL_PRIMARY_BUCKETS` | S3_* (AWS) | everything, as before |
| LEGACY_R2_READ_ONLY | `LEGACY_R2_BUCKETS` (default `proovra-prod-assets`) | LEGACY_R2_* | `GetObject`, `HeadObject`, `HeadBucket`, `ListObjectsV2` only. The client refuses every other command in code, presigned PUT included. Listing serves only the admin count of unreferenced objects. |
| UNKNOWN | anything else | none | refused with `UNKNOWN_LOCATION` in every deployed environment |

The primary client refuses any command that names a non-primary bucket. That
includes destruction ports, tagging and copy sources. Such a command is never sent
to the wrong provider.

All checks stay as they were:

- pinned versions are honoured;
- the integrity recheck compares the bytes with the recorded or signed SHA-256;
- download routes still classify failures through `guardStoredArtifact`.

When the legacy location cannot be read, its objects stay visibly unavailable:

- **Downloads:** answer 503 `STORAGE_ACCESS_FAILED`. The log names the diagnostic:
  `LOCATION_NOT_CONFIGURED`, `UNKNOWN_LOCATION`, `ACCESS_DENIED`,
  `OBJECT_OR_VERSION_MISSING`, `DIGEST_MISMATCH` or `TRANSIENT`.
- **Listings:** omit the link. The page does not fail.
- **Integrity recheck:** reports `UNAVAILABLE`, never "missing".
- **Admin view:** `/admin/evidence-ops` → *Storage locations* shows the location and
  its counts: records by class, never-uploaded drafts, reports with no recorded
  digest (at most size-verified), and objects preserved but referenced by no row
  (counted by prefix, never served).
- **Multipart records:** read part by part from the recorded part keys. Each part
  is verified against `evidence_parts.sha256`, then the pipe composite against
  `file_sha256`. Legacy single-part records used the composite too, and the
  integrity check accepts it. The record's own `.../original` key, which does not
  exist for them, is never read for bytes.

The capture reaper:

- never lists or deletes at a non-writable location;
- stamps such a released draft with `released_objects_skipped_at_utc` and
  `released_objects_skip_reason`;
- re-evaluates it once a day, using the registry only.

### Production configuration (owner)

Create a Cloudflare R2 API token:

- permission: **Object Read only**;
- scope: **only** the bucket `proovra-prod-assets`;
- no TTL beyond what the recovery needs.

Give the API and the worker:

- `LEGACY_R2_ACCOUNT_ID`: the 32-hex account id;
- `LEGACY_R2_ACCESS_KEY_ID` and `LEGACY_R2_SECRET_ACCESS_KEY`: from the token.

Optional:

- `LEGACY_S3_ENDPOINT`: overrides the derived `https://<account>.r2.cloudflarestorage.com`;
- `LEGACY_R2_BUCKETS`: defaults to `proovra-prod-assets`;
- `S3_ADDITIONAL_PRIMARY_BUCKETS`: only if a row names another bucket on the AWS endpoint.

Check the last one before deploying. Run this read-only query:

```sql
SELECT storage_bucket, count(*) FROM evidence GROUP BY 1;
```

Run the same query on `evidence_parts`, `reports`, `verification_packages` and
`evidence_part_derived_assets`. Every bucket in the results must be `S3_BUCKET`
or the legacy bucket.

Then prove each object with
`node dist/scripts/legacy-bucket-object-locator.js`. Every referenced row should
read `MATCH_SHA256`, or `SIZE_MATCH_NO_DB_SHA256` where no digest was recorded.

Browser downloads of legacy objects go to the R2 endpoint, which the web CSP
already allows (`*.r2.cloudflarestorage.com`). Presigned URLs are opened as
top-level navigations or downloads. A cross-origin `fetch` of them would also need
an R2 CORS rule.

## Why read access instead of a copy

- **No data moves and no row changes.** Moving evidence means rewriting the custody
  location of sealed records. That is an irreversible, audit-relevant act.
- **The original stays authoritative.** Read access keeps the bytes, versions and
  provider metadata exactly as they were sealed. Digests are still verified on
  every integrity read.
- **Small, reversible change.** Removing the LEGACY_R2_* variables returns the
  rows to "visibly unavailable". Nothing has to be rolled back.
- **The blocker is a credential, not a transfer.** The owner has to provision
  a read-only token for either option. Read access needs nothing more.

## If a copy R2 → AWS is ever required (NOT implemented)

Only do a copy after an owner decision, as a separate, reviewed, resumable tool.
Plan:

1. **Freeze the inventory.**
   - Run `legacy-bucket-inventory --objects`.
   - Store its output as the manifest: row, table, bucket, key, version, size and
     recorded SHA-256.
   - Exclude rows with active legal holds or destruction in progress. There are
     none today, but check again.
2. **Verify the source.**
   - For each manifest entry, stream the R2 object through SHA-256, using the
     read-only token.
   - Require a match with the recorded digest: `file_sha256` for single files,
     `evidence_parts.sha256` for parts, `pdf_sha256` for reports.
   - For multipart records, also check that the composite equals the signed
     fingerprint.
   - Record `SOURCE_VERIFIED`, or stop that entry and flag it as an integrity
     incident. Never copy bytes that do not match.
3. **Copy to a new key namespace** on AWS, for example
   `legacy-r2/<original key>`:
   - use `PutObject` with `ChecksumSHA256`, so the store rejects corrupted bytes;
   - apply the record's Object Lock retention (`resolveEvidenceObjectRetention`)
     to the new version;
   - copy the original Content-Type and the R2 metadata into object metadata;
   - record the new `VersionId`;
   - never overwrite an existing key.
4. **Verify the destination independently.**
   - Make a fresh `GET` of the destination version with a different client.
   - Its SHA-256 must equal the recorded digest. Also compare the size.
   - `HEAD` the object and confirm the retention mode and retain-until date.
   - Record `DEST_VERIFIED`.
5. **Preserve custody.**
   - Append a custody/audit event per record, for example
     `EVIDENCE_STORAGE_RELOCATED`.
   - The event carries: the source provider, bucket, key and version; the
     destination bucket, key and version; both digests; the operator; and the
     manifest id.
   - Never alter or re-sign the sealed fingerprint. The digest is unchanged by
     construction.
6. **Switch references only after verification.**
   - Each row gets a single, conditional `UPDATE` per row:
     `WHERE storage_bucket = 'proovra-prod-assets' AND storage_key = <old>`.
   - It sets the new bucket, key and version, in a transaction with the custody
     event.
   - Change only rows marked `DEST_VERIFIED`.
7. **Keep the originals.**
   - Do not delete or modify the R2 objects. The token stays read-only.
   - Keep the bucket until the owner decides otherwise, and at least until the
     longest retention of the records it held.
8. **Make it resumable.**
   - Keep the manifest state per entry: `PENDING` → `SOURCE_VERIFIED` →
     `COPIED` → `DEST_VERIFIED` → `REPOINTED`.
   - Store it in a dedicated table or a durable JSON file.
   - Every step is idempotent: an existing destination key with a matching digest
     counts as `COPIED`.
9. **Rollback.**
   - Before `REPOINTED`, there is nothing to roll back. The destination objects
     are inert.
   - After it, the custody event holds the old location. A reverse conditional
     `UPDATE` restores the pointers, because the R2 originals still exist.
   - Locked AWS copies remain until their retention ends. Plan the storage cost
     for that.

Keep provider-aware read access in place during the copy. Remove `proovra-prod-assets`
from `LEGACY_R2_BUCKETS` only after no row references it.
