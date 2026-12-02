/**
 * 2026-12-02 — task-specific save failures (production Sentry 165133362 / 165134509:
 * a saved view and a policy save failed in the database and the page said
 * "Your evidence data has not been changed"). The real ApiError shapes are used.
 */
import { describe, expect, it } from "vitest";

import { ApiError } from "../../lib/api";
import { isPersistenceFailure, saveFailureMessage } from "../../lib/feedback/save-failure";

const apiError = (status: number, code: string, requestId?: string) =>
  new ApiError({ error: { code, message: "x", ...(requestId ? { requestId } : {}) } } as never, status);

describe("saveFailureMessage", () => {
  it("a server failure on a saved view names the task, keeps the entries and carries the reference", () => {
    expect(saveFailureMessage(apiError(500, "INTERNAL_ERROR", "req-1"), "view")).toBe(
      "Couldn't save this view. Your entries are kept. Reference: req-1",
    );
  });

  it("a server failure on settings names the task; no evidence-data sentence", () => {
    const m = saveFailureMessage(apiError(503, "SERVICE_UNAVAILABLE"), "settings");
    expect(m).toBe("Couldn't save these settings. Your changes are kept.");
    expect(m).not.toMatch(/evidence data/);
  });

  it("a lost connection is a persistence failure too", () => {
    expect(isPersistenceFailure(new TypeError("Failed to fetch"))).toBe(true);
    expect(saveFailureMessage(new TypeError("Failed to fetch"), "view")).toBe("Couldn't save this view. Your entries are kept.");
  });

  it("an authored refusal keeps its own sentence (permission, validation)", () => {
    expect(isPersistenceFailure(apiError(403, "FORBIDDEN"))).toBe(false);
    expect(isPersistenceFailure(apiError(422, "VALIDATION_ERROR"))).toBe(false);
    expect(saveFailureMessage(apiError(403, "FORBIDDEN"), "settings")).not.toMatch(/Couldn't save these settings/);
  });
});
