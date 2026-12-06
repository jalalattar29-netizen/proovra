/**
 * ACCOUNT ACTIVITY DEFINITION — contract (PRA-A-05, PRA-A-06, PRA-A-07,
 * PRA-A-19, PRA-C-10). docs/architecture/account-activity-definition.md.
 *
 * The allow-list used to name eleven types nothing wrote and to miss most of
 * what signed-in people actually do. This contract reads every analytics
 * emitter in the API and the worker and holds two things:
 *   1. every allow-listed type has a live emitter (or is the browser's
 *      `page_view`, the only type the ingest accepts);
 *   2. every emitted type is classified — qualifying, or not activity with a
 *      reason — so a new emitter cannot silently stay invisible or count.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { ANALYTICS_EVENT_NAMES } from "@proovra/shared";

import {
  ACTIVE_USER_DEFINITION,
  LEGACY_SIGN_IN_EVENT_TYPE,
  legacySignInEventWhere,
  NON_ACTIVITY_ANALYTICS_EVENT_TYPES,
  NON_ACTIVITY_EVENT_NOTES,
  QUALIFYING_ACTIVITY_EVENT_TYPES,
} from "../src/services/identity/sign-in-activity.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../../..");
const ROOTS = [resolve(REPO, "services/api/src"), resolve(REPO, "services/worker/src")];

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (/\.ts$/.test(p) && !/\.(test|spec)\.ts$/.test(p) && !/\.d\.ts$/.test(p)) yield p;
  }
}

/** Calls that write one analytics row, with the literal event type(s) they pass. */
const WRITER = /\b(writeAnalyticsEvent|appendWorkerAnalyticsEvent|trackBillingEvent|fire[A-Za-z]*Analytics[A-Za-z]*)\(\{/g;

function emittedAnalyticsTypes(): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const root of ROOTS) {
    for (const file of walk(root)) {
      const src = readFileSync(file, "utf8");
      for (const m of src.matchAll(WRITER)) {
        const body = src.slice(m.index!, m.index! + 1500);
        const at = body.indexOf("eventType:");
        if (at < 0) continue;
        // The eventType expression runs to the first comma that ends a line
        // (a literal, or a multi-line ternary over literals).
        const rest = body.slice(at + "eventType:".length);
        const end = rest.search(/,\s*\n/);
        const expr = end < 0 ? rest : rest.slice(0, end);
        const line = src.slice(0, m.index!).split("\n").length;
        for (const lit of expr.matchAll(/"([a-z0-9_]+)"/g)) {
          const where = `${relative(REPO, file).replace(/\\/g, "/")}:${line}`;
          out.set(lit[1]!, [...(out.get(lit[1]!) ?? []), where]);
        }
      }
    }
  }
  return out;
}

describe("account activity definition — every emitter classified, every listed type live", () => {
  const emitted = emittedAnalyticsTypes();
  const qualifying = new Set<string>(QUALIFYING_ACTIVITY_EVENT_TYPES);
  const excluded = new Set<string>(Object.keys(NON_ACTIVITY_ANALYTICS_EVENT_TYPES));

  it("the scan finds the known emitters (sanity: the scanner is not blind)", () => {
    for (const t of ["case_list_viewed", "team_invite_created", "report_generated", "login_completed", "billing_payment_succeeded"]) {
      expect(emitted.has(t), t).toBe(true);
    }
    expect(emitted.size).toBeGreaterThan(40);
  });

  it("PRA-A-05: every allow-listed type is emitted by the server, or is the browser page_view", () => {
    const dead = [...qualifying].filter(
      (t) => !emitted.has(t) && !(ANALYTICS_EVENT_NAMES as readonly string[]).includes(t),
    );
    expect(dead).toEqual([]);
  });

  it("PRA-A-05: every emitted analytics type is classified — qualifying or not activity with a reason", () => {
    const unclassified = [...emitted.keys()].filter((t) => !qualifying.has(t) && !excluded.has(t));
    expect(unclassified, JSON.stringify(Object.fromEntries(unclassified.map((t) => [t, emitted.get(t)])))).toEqual([]);
    // And no type is in both lists.
    expect([...qualifying].filter((t) => excluded.has(t))).toEqual([]);
    // Every exclusion is a real emitter too (no dead classifications).
    expect([...excluded].filter((t) => !emitted.has(t))).toEqual([]);
  });

  it("PRA-A-05: the emitted team names replace the ones nothing wrote", () => {
    expect(qualifying.has("team_invite_created")).toBe(true);
    expect(qualifying.has("team_invite_accepted")).toBe(true);
    expect(qualifying.has("team_member_invited")).toBe(false);
    expect(qualifying.has("team_member_joined")).toBe(false);
  });

  it("PRA-A-05: signed-in work through the API counts — cases, workspaces, search, AI review, billing, batch", () => {
    for (const t of [
      "case_list_viewed",
      "case_viewed",
      "case_created",
      "team_viewed",
      "search_suggestions_requested",
      "ai_chat_request",
      "billing_checkout_started",
      "subscription_cancellation_requested",
      "batch_job_created",
    ]) {
      expect(qualifying.has(t), t).toBe(true);
    }
  });

  it("PRA-A-06 / PRA-C-10: every qualifying type except page_view is written by an authenticated API route, never by the worker", () => {
    for (const t of qualifying) {
      if (t === "page_view") continue;
      const sites = emitted.get(t) ?? [];
      expect(sites.length, t).toBeGreaterThan(0);
      expect(sites.every((s) => s.startsWith("services/api/src/routes/")), `${t}: ${sites.join(", ")}`).toBe(true);
    }
    // The client ingest still accepts only page_view: nothing here adds client tracking.
    expect([...ANALYTICS_EVENT_NAMES]).toEqual(["page_view"]);
  });

  it("PRA-A-07: the worker's report_generated is not activity; a person's request counts from the request row", () => {
    expect(qualifying.has("report_generated")).toBe(false);
    expect(excluded.has("report_generated")).toBe(true);
    expect(emitted.get("report_generated")!.every((s) => s.startsWith("services/worker/src/"))).toBe(true);
  });

  it("sign-in, sign-out, reset, registration, recovery and platform billing writes are not activity", () => {
    for (const t of [
      "login_completed",
      "register_completed",
      "logout_completed",
      "password_reset_completed",
      "mfa_recovery_verify_succeeded",
      "billing_payment_succeeded",
      "billing_plan_changed",
      "team_seat_limit_reached",
    ]) {
      expect(qualifying.has(t), t).toBe(false);
    }
    expect(NON_ACTIVITY_EVENT_NOTES.join(" ")).toMatch(/intake/);
    expect(ACTIVE_USER_DEFINITION).toMatch(/native app/);
  });

  it("PRA-A-19: a legacy sign-in event counts only before the session inventory began", () => {
    const boundary = new Date("2026-06-03T10:00:00.000Z");
    expect(legacySignInEventWhere(boundary)).toEqual({
      eventType: LEGACY_SIGN_IN_EVENT_TYPE,
      userId: { not: null },
      createdAt: { lt: boundary },
    });
    // No inventory yet: every legacy event is the record.
    expect(legacySignInEventWhere(null)).toEqual({ eventType: "login_completed", userId: { not: null } });
  });

  it("People and the period figures read the same sign-in boundary", () => {
    const people = readFileSync(resolve(REPO, "services/api/src/services/admin/people.service.ts"), "utf8");
    const activity = readFileSync(resolve(REPO, "services/api/src/services/admin/account-activity.service.ts"), "utf8");
    for (const src of [people, activity]) {
      expect(src).toMatch(/readSessionInventoryStart\(client\)/);
      expect(src).toMatch(/legacySignInEventWhere\(inventoryStart\)/);
      // No reader of a raw, unbounded login_completed is left.
      expect(src).not.toMatch(/eventType: "login_completed"/);
    }
  });
});
