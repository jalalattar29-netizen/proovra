/**
 * OA-12 — the bounded probe every owner-page dependency read goes through.
 */

import { describe, expect, it } from "vitest";

import { boundedProbe, probeFailureSentence } from "../src/services/admin/bounded-probe.js";

describe("OA-12 — boundedProbe", () => {
  it("returns the value of work that answers", async () => {
    const r = await boundedProbe(async () => 42, 200);
    expect(r).toMatchObject({ outcome: "answered", value: 42 });
  });

  it("work that never settles is 'timed_out' at the deadline — not a hang and not a value", async () => {
    const started = Date.now();
    const r = await boundedProbe(() => new Promise<number>(() => {}), 120);
    const elapsed = Date.now() - started;
    expect(r.outcome).toBe("timed_out");
    expect(r.value).toBeNull();
    expect(elapsed).toBeGreaterThanOrEqual(100);
    expect(elapsed).toBeLessThan(2000);
    expect(probeFailureSentence("Redis", r as never)).toMatch(/did not answer within/);
    expect(probeFailureSentence("Redis", r as never)).toMatch(/not a healthy reading/);
  });

  it("work that rejects, or throws synchronously, is 'failed' and tells the logger why", async () => {
    const seen: unknown[] = [];
    const rejected = await boundedProbe(async () => {
      throw new Error("ECONNRESET");
    }, 200, (e) => seen.push(e));
    expect(rejected.outcome).toBe("failed");
    const thrown = await boundedProbe(() => {
      throw new Error("sync");
    }, 200, (e) => seen.push(e));
    expect(thrown.outcome).toBe("failed");
    expect(seen).toHaveLength(2);
    // The operator-facing sentence never carries the cause.
    expect(probeFailureSentence("Redis", rejected as never)).not.toMatch(/ECONNRESET/);
  });

  it("a late rejection of abandoned work is not an unhandled rejection", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      const r = await boundedProbe(
        () => new Promise<number>((_resolve, reject) => setTimeout(() => reject(new Error("late")), 150)),
        50,
      );
      expect(r.outcome).toBe("timed_out");
      await new Promise((resolve) => setTimeout(resolve, 250));
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("a lazy thenable (how a Prisma query behaves) is started exactly once", async () => {
    let starts = 0;
    const lazy = () => ({
      then(onFulfilled: (v: number) => unknown, onRejected?: (e: unknown) => unknown) {
        starts += 1;
        return new Promise<number>(() => {}).then(onFulfilled, onRejected);
      },
    });
    const r = await boundedProbe(() => lazy() as unknown as Promise<number>, 60);
    expect(r.outcome).toBe("timed_out");
    // Observed for the race AND abandoned afterwards — still one start.
    expect(starts).toBe(1);
  });
});
