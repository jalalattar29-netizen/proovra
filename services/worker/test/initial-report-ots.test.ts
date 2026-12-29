import { afterEach, expect, it, vi } from "vitest";
import { awaitInitialReportOts } from "../src/initial-report-ots.js";

const empty = { otsStatus: null, otsProofBase64: null };
afterEach(() => { vi.useRealTimers(); });

it("reads the committed pending state before continuing after a 359 ms race", async () => {
  vi.useFakeTimers({ toFake: ["performance", "setTimeout", "clearTimeout"] });
  let status: string | null = null;
  setTimeout(() => { status = "PENDING"; }, 359);
  const snapshot = vi.fn();
  const work = awaitInitialReportOts(empty, async () => ({ otsStatus: status }), 30000)
    .then(() => snapshot(status));
  await vi.advanceTimersByTimeAsync(358);
  expect(snapshot).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(342);
  await work;
  expect(snapshot).toHaveBeenCalledWith("PENDING");
});

it("leaves stored outcomes untouched", async () => {
  const read = vi.fn(async () => null);
  for (const otsStatus of ["PENDING", "ANCHORED", "FAILED", "DISABLED"]) {
    await awaitInitialReportOts({ ...empty, otsStatus }, read, 30000);
  }
  expect(read).not.toHaveBeenCalled();
});

it("bounds the wait without inventing a result", async () => {
  vi.useFakeTimers({ toFake: ["performance", "setTimeout", "clearTimeout"] });
  const read = vi.fn(async () => ({ otsStatus: null }));
  const work = awaitInitialReportOts(empty, read, 500);
  await vi.advanceTimersByTimeAsync(500);
  await work;
  expect(read).toHaveBeenCalledTimes(4);
  expect(empty.otsStatus).toBeNull();
});
