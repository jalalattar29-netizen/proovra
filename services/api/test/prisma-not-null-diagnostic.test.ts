/**
 * 2026-12-02 — Sentry 165133362 / 165134509 read "Null constraint violation on the
 * (not available)": @prisma/adapter-pg looks for the column in the DETAIL's
 * "Key (…)", which a NOT NULL violation never has. The error still carries
 * PostgreSQL's SQLSTATE and message in meta.driverAdapterError.cause (shape below
 * captured from Prisma 7.4.2 + adapter-pg against PostgreSQL). The diagnostic
 * keeps the SQLSTATE, column and relation (identifiers only, never row values).
 */
import { describe, expect, it } from "vitest";

import { notNullViolationTarget, readPrismaDiagnostic } from "../src/server.js";

function p2011(originalMessage: string, extra: Record<string, unknown> = {}) {
  const err = new Error("\nInvalid `prisma.savedSearchView.create()` invocation:\n\n\nNull constraint violation on the (not available)") as Error & {
    code: string;
    meta: Record<string, unknown>;
  };
  err.name = "PrismaClientKnownRequestError";
  err.code = "P2011";
  err.meta = {
    modelName: "SavedSearchView",
    driverAdapterError: { name: "DriverAdapterError", cause: { originalCode: "23502", originalMessage, kind: "NullConstraintViolation", ...extra } },
  };
  return err;
}

describe("NOT NULL violations name their column in the diagnostic", () => {
  it("reads SQLSTATE, column and relation from the adapter's cause", () => {
    const d = readPrismaDiagnostic(p2011('null value in column "id" of relation "saved_search_views" violates not-null constraint'));
    expect(d.code).toBe("P2011");
    expect(d.meta.modelName).toBe("SavedSearchView");
    expect(d.database).toEqual({ sqlState: "23502", column: "id", relation: "saved_search_views" });
  });

  it("never reads the DETAIL (row values)", () => {
    const d = readPrismaDiagnostic(p2011('null value in column "id" of relation "t" violates not-null constraint', { detail: "Failing row contains (secret@example.com)" }));
    expect(JSON.stringify(d)).not.toContain("secret@example.com");
  });

  it("an older PostgreSQL message without the relation still names the column", () => {
    expect(notNullViolationTarget('null value in column "team_id" violates not-null constraint')).toEqual({ column: "team_id", relation: null });
  });

  it("other errors and foreign messages give nulls", () => {
    expect(notNullViolationTarget("duplicate key value violates unique constraint")).toEqual({ column: null, relation: null });
    expect(notNullViolationTarget(undefined)).toEqual({ column: null, relation: null });
    const e = new Error("x") as Error & { code: string; meta: Record<string, unknown> };
    e.name = "PrismaClientKnownRequestError";
    e.code = "P2002";
    e.meta = {};
    expect(readPrismaDiagnostic(e).database).toEqual({ sqlState: null, column: null, relation: null });
  });
});
