/**
 * The intake submission limits contract (src/intake-limits.ts): the numbers
 * the API, the web creator, the public page and the native app all read.
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  INTAKE_DEFAULT_MAX_SUBMISSION_BYTES,
  INTAKE_FILES_PER_SUBMISSION_DEFAULT,
  INTAKE_FILES_PER_SUBMISSION_MAX,
  INTAKE_FILES_PER_SUBMISSION_MIN,
  MAX_EVIDENCE_PARTS,
  effectiveIntakeFileLimit,
  effectiveIntakeSubmissionBytes,
  formatBinaryBytes,
  intakeFileLimitSentence,
  isValidIntakeFileLimit,
} from "../dist/index.js";

test("new links default to 50; creators choose 1..200; 200 is the record bound", () => {
  assert.equal(INTAKE_FILES_PER_SUBMISSION_DEFAULT, 50);
  assert.equal(INTAKE_FILES_PER_SUBMISSION_MIN, 1);
  assert.equal(INTAKE_FILES_PER_SUBMISSION_MAX, 200);
  assert.equal(INTAKE_FILES_PER_SUBMISSION_MAX, MAX_EVIDENCE_PARTS);
  for (const ok of [1, 10, 50, 200]) assert.equal(isValidIntakeFileLimit(ok), true, String(ok));
  for (const bad of [0, 201, 10.5, -1, "10", null, undefined]) assert.equal(isValidIntakeFileLimit(bad), false, String(bad));
});

test("a stored limit is kept as stored; unset is the maximum, never 'no limit'", () => {
  assert.equal(effectiveIntakeFileLimit(10), 10, "an existing 10-file link stays 10");
  assert.equal(effectiveIntakeFileLimit(50), 50);
  assert.equal(effectiveIntakeFileLimit(null), 200);
  assert.equal(effectiveIntakeFileLimit(undefined), 200);
  assert.equal(effectiveIntakeFileLimit(0), 200);
  assert.equal(effectiveIntakeFileLimit(500), 200, "no link can promise more than a record holds");
});

test("the submission byte limit is the record ceiling or the link's lower one", () => {
  assert.equal(INTAKE_DEFAULT_MAX_SUBMISSION_BYTES, 1024 ** 3);
  assert.equal(effectiveIntakeSubmissionBytes(null), 1024 ** 3);
  assert.equal(effectiveIntakeSubmissionBytes("1048576"), 1024 * 1024);
  assert.equal(effectiveIntakeSubmissionBytes(1024 * 1024), 1024 * 1024);
  assert.equal(effectiveIntakeSubmissionBytes(5n * 1024n ** 3n), 1024 ** 3, "a higher link value is still bounded by the record");
  assert.equal(effectiveIntakeSubmissionBytes("not a number"), 1024 ** 3);
});

test("byte counts are stated in binary units", () => {
  assert.equal(formatBinaryBytes(1024 ** 3), "1 GiB");
  assert.equal(formatBinaryBytes(500 * 1024 * 1024), "500 MiB");
  assert.equal(formatBinaryBytes(1.5 * 1024 * 1024), "1.5 MiB");
  assert.equal(formatBinaryBytes(700 * 1024), "700 KiB");
  assert.equal(formatBinaryBytes(1), "1 byte");
  assert.equal(formatBinaryBytes(900), "900 bytes");
  assert.doesNotMatch(formatBinaryBytes(1024 ** 3), /GB|MB/);
  // Just under a whole unit rolls up instead of reading "1024 MiB".
  assert.equal(formatBinaryBytes(1024 ** 3 - 368), "1 GiB");
});

test("the limit sentence never says 'unlimited'", () => {
  assert.equal(intakeFileLimitSentence(1), "Up to 1 file per submission.");
  assert.equal(intakeFileLimitSentence(50), "Up to 50 files per submission.");
});
