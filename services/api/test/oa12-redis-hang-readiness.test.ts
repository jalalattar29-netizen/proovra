/**
 * OA-12 — A REDIS THAT ACCEPTS THE SOCKET AND NEVER REPLIES.
 *
 * "Redis is down" usually means the connection is refused, and every probe
 * here already failed fast on that. A paused container, a saturated instance
 * or a black-holed route behaves differently: the TCP connection succeeds and
 * then nothing comes back. Reproduced locally by `docker pause` on Redis:
 * `GET /v1/admin/overview` and `GET /v1/admin/platform-health` did not answer
 * in 25 s.
 *
 * Two defects in the readiness aggregator, both proved here with a client
 * whose commands never settle:
 *
 *   1. `checkRedis` awaited `withTimeout(client.ping(), null, 1000)` and
 *      ignored the result, so after one second it fell through and reported
 *      "Redis reachable" — HEALTHY, about a Redis that had not answered.
 *   2. `readRedisEvictionPolicy` awaited `client.info("memory")` with no bound
 *      at all, so the aggregator — and every page that awaits it — never
 *      returned.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const redis = vi.hoisted(() => ({
  /** What `connect()` and the commands do. */
  connect: "ok" as "ok" | "never",
  commands: "ok" as "ok" | "never",
  disconnects: 0,
  constructed: 0,
}));

const NEVER = () => new Promise<never>(() => {});

vi.mock("ioredis", () => ({
  default: class {
    constructor() {
      redis.constructed += 1;
    }
    on() {
      return this;
    }
    connect() {
      return redis.connect === "ok" ? Promise.resolve() : NEVER();
    }
    ping() {
      return redis.commands === "ok" ? Promise.resolve("PONG") : NEVER();
    }
    info() {
      return redis.commands === "ok"
        ? Promise.resolve("# Memory\r\nmaxmemory_policy:noeviction\r\n")
        : NEVER();
    }
    disconnect() {
      redis.disconnects += 1;
    }
  },
}));

import { checkRedis, readRedisEvictionPolicy } from "../src/runtime/runtime-readiness.js";

beforeEach(() => {
  redis.connect = "ok";
  redis.commands = "ok";
  redis.disconnects = 0;
  redis.constructed = 0;
  process.env.REDIS_URL = process.env.REDIS_URL || "redis://127.0.0.1:1";
});

describe("OA-12 — the Redis readiness probe against a server that never replies", () => {
  it("control: a Redis that answers is HEALTHY and its eviction policy is read", async () => {
    const r = await checkRedis();
    expect(r.status).toBe("HEALTHY");
    expect(await readRedisEvictionPolicy()).toBe("noeviction");
  });

  it("a ping that never comes back is CRITICAL — not HEALTHY after a one-second wait", async () => {
    redis.commands = "never";
    const started = Date.now();
    const r = await checkRedis();
    const elapsed = Date.now() - started;

    expect(r.status).toBe("CRITICAL");
    expect(r.reasonCode).toBe("redis_unreachable");
    expect(r.metadata).toMatchObject({ configured: true, reachable: false });
    expect(r.detail).toMatch(/did not answer within 1000ms/);
    // Bounded: one connect deadline plus one ping deadline, with headroom.
    expect(elapsed).toBeLessThan(4000);
    // The one-shot client is closed; nothing is left retrying.
    expect(redis.disconnects).toBe(redis.constructed);
  });

  it("a connect that never completes is CRITICAL and bounded", async () => {
    redis.connect = "never";
    const started = Date.now();
    const r = await checkRedis();
    expect(r.status).toBe("CRITICAL");
    expect(Date.now() - started).toBeLessThan(4000);
    expect(redis.disconnects).toBe(redis.constructed);
  });

  it("the eviction-policy read returns 'not known' instead of never returning", async () => {
    redis.commands = "never";
    const started = Date.now();
    // null = the server did not report it. It is not a finding and not a pass.
    expect(await readRedisEvictionPolicy()).toBeNull();
    expect(Date.now() - started).toBeLessThan(4000);
    expect(redis.disconnects).toBe(redis.constructed);
  });
});
