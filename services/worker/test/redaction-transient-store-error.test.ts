import { describe, expect, it } from "vitest";

import { isTransientStoreErrorMessage } from "../src/redaction/transient-store-error.js";

describe("redaction renders: which errors are retried (transient store) and which fail the row", () => {
  it.each([
    "503 Service Unavailable",
    "503 Service Unavailable after the body was sent",
    "503 SlowDown",
    "SlowDown",
    "We encountered an internal error. InternalError",
    "upstream answered 502",
    "HTTP status 500: bad gateway",
    "connect ECONNREFUSED 127.0.0.1:9000",
    "aborted at the write deadline ETIMEDOUT",
    "socket hang up ETIMEDOUT",
    "getaddrinfo EAI_AGAIN minio",
  ])("retried: %s", (message) => {
    expect(isTransientStoreErrorMessage(message)).toBe(true);
  });

  it.each([
    // The CI failure on 4bad90433: a database refusal whose constraint name held "508".
    'new row for relation "redaction_page_previews" violates check constraint "c3pv_no_ready_508ec712"',
    'new row for relation "redaction_derivatives" violates check constraint "ck_503_fixture"',
    "NoSuchKey: redactions/team/previews/p1/page-0-5a503b7c9d1e2f30.png",
    "row 0d1e2f30-5000-4a50-8e51-511223344556 is not RENDERING",
    "page 7 could not be rasterized",
    "renderer_failed",
  ])("fails the row: %s", (message) => {
    expect(isTransientStoreErrorMessage(message)).toBe(false);
  });
});
