import { beforeEach, describe, expect, it, vi } from "vitest";
import { decodeSignInTimelineCursor, encodeSignInTimelineCursor, validTimelineCursor } from "../src/services/admin/sign-in-timeline-cursor.js";

const db = vi.hoisted(() => ({ findMany: vi.fn() }));
vi.mock("../src/db.js", () => ({ prisma: { authenticatedSession: { findMany: db.findMany } } }));
vi.mock("../src/services/admin/account-identity.js", () => ({
  resolveAccountIdentities: async () => new Map(),
}));
import { buildPlatformTimeline } from "../src/services/admin/timeline.service.js";

type Row = { id: string; userId: string; issuedAtUtc: Date; authMethod: string; countryCode: null };
let rows: Row[];
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
beforeEach(() => {
  rows = [];
  db.findMany.mockReset();
  db.findMany.mockImplementation(async ({ where, take, orderBy }) => {
    expect(orderBy).toEqual([{ issuedAtUtc: "desc" }, { id: "desc" }]);
    // Assert the canonical interactive-session predicate remains part of every read.
    expect(where.AND[0]).toEqual({ parentSessionIdHash: null, OR: [{ authMethod: { in: ["PASSWORD", "MAGIC_LINK", "SOCIAL_OAUTH", "SAML", "OIDC"] } }, { authMethod: null }] });
    const boundary = where.AND.find((x: { OR?: Array<{ issuedAtUtc?: unknown }>; issuedAtUtc?: unknown }) => x.issuedAtUtc || x.OR?.some(part => part.issuedAtUtc));
    return rows.filter(r => {
      if (!boundary) return true;
      if (boundary.OR) return r.issuedAtUtc < boundary.OR[0].issuedAtUtc.lt ||
        (+r.issuedAtUtc === +boundary.OR[1].issuedAtUtc && r.id < boundary.OR[1].id.lt);
      return r.issuedAtUtc < boundary.issuedAtUtc.lt;
    }).sort((a, b) => +b.issuedAtUtc - +a.issuedAtUtc || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)).slice(0, take);
  });
});
function seed(count: number, tied = false) {
  rows = Array.from({ length: count }, (_, n) => ({
    id: id(n + 1), userId: id(9000 + n),
    issuedAtUtc: new Date(Date.UTC(2026, 11, 9, 12, 0, tied ? 0 : n)), authMethod: "PASSWORD", countryCode: null,
  }));
}

describe("admin sign-in history continuation", () => {
  for (const count of [0, 1, 24, 25, 26, 50, 76]) {
    it(`${count} sign-ins remain reachable in bounded newest-first pages`, async () => {
      seed(count);
      const all = [];
      let cursor: string | null = null;
      let pages = 0;
      do {
        const page = await buildPlatformTimeline({ source: "sign_in", limit: 25, cursor });
        expect(page.items.length).toBeLessThanOrEqual(25);
        all.push(...page.items);
        cursor = page.nextCursor;
        expect(++pages).toBeLessThan(10);
      } while (cursor);
      expect(all.map(r => r.id)).toEqual([...rows].reverse().map(r => r.id));
      expect(new Set(all.map(r => r.id)).size).toBe(count);
      for (const [args] of db.findMany.mock.calls) expect(args.take).toBe(26);
    });
  }
  it("does not lose sessions sharing the boundary millisecond", async () => {
    seed(76, true);
    const all: string[] = [];
    let cursor: string | null = null;
    do {
      const page = await buildPlatformTimeline({ source: "sign_in", limit: 25, cursor });
      all.push(...page.items.map(r => r.id!)); cursor = page.nextCursor;
    } while (cursor);
    expect(all).toEqual([...rows].reverse().map(r => r.id));
    expect(new Set(all).size).toBe(76);
  });
  it("newer arrivals do not repeat or displace the continuation", async () => {
    seed(50);
    const first = await buildPlatformTimeline({ source: "sign_in", limit: 25 });
    rows.push({ ...rows[0], id: id(999), issuedAtUtc: new Date("2026-12-10T00:00:00.000Z") });
    const second = await buildPlatformTimeline({ source: "sign_in", limit: 25, cursor: first.nextCursor });
    expect([...first.items, ...second.items].map(r => r.id)).toEqual(rows.slice(0, 50).reverse().map(r => r.id));
    expect(second.nextCursor).toBeNull();
  });
  it("retains legacy timestamp cursor support", async () => {
    seed(30);
    const page = await buildPlatformTimeline({ source: "sign_in", limit: 25, cursor: rows[10].issuedAtUtc.toISOString() });
    expect(page.items.map(r => r.id)).toEqual(rows.slice(0, 10).reverse().map(r => r.id));
  });
  it("does not claim sign-ins belong to a selected organization", async () => {
    seed(30);
    const page = await buildPlatformTimeline({ source: "sign_in", organizationId: id(100), limit: 25 });
    expect(page.items).toEqual([]); expect(page.nextCursor).toBeNull(); expect(db.findMany).not.toHaveBeenCalled();
  });
  it("preserves severity filtering", async () => {
    seed(30);
    const page = await buildPlatformTimeline({ source: "sign_in", severity: "high", limit: 25 });
    expect(page.items).toEqual([]); expect(page.nextCursor).toBeNull();
  });
  it("round-trips an opaque cursor and rejects malformed cursor data", () => {
    const cursor = { at: "2026-12-09T12:00:00.000Z", id: id(25) };
    expect(decodeSignInTimelineCursor(encodeSignInTimelineCursor(cursor))).toEqual(cursor);
    for (const bad of ["", "broken", "si1.garbage", "si1." + Buffer.from('["invalid","x"]').toString("base64url")]) {
      expect(validTimelineCursor(bad)).toBe(false);
    }
    expect(validTimelineCursor(cursor.at)).toBe(true);
  });
});
