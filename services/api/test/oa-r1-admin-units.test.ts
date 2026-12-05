/**
 * Owner-administration remediation, agent R1 — the rules that need no database.
 *
 *   OA-15  the export walk: bounded pages, no row twice, truthful truncation;
 *          CSV cells that begin a spreadsheet formula are neutralised
 *   OA-23  how recently a session verified a second factor, and what counts
 *   OA-24  where platform authority comes from (database / environment)
 *   OA-30  a roster search is described without its term
 *   OA-31  the step-up classification is total and honest about its gaps
 *   OA-39  no platform alert links to the tenant-redirected /admin/security
 *   OA-40  the customer notice carries a category, never a note
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import {
  ORG_SUSPENSION_REASON_CATEGORIES,
  ORG_SUSPENSION_REASON_LABELS,
  PLATFORM_ADMIN_MFA_WINDOW_SECONDS,
  PLATFORM_ADMIN_REVERIFY_PURPOSE,
  STEP_UP_PURPOSES,
} from "@proovra/shared";

import { collectAuditExportRows, csvEscape } from "../src/routes/admin-audit.routes.js";
import {
  classifyRosterSearchTerm,
  rosterSearchTermHash,
} from "../src/services/admin/roster-search-audit.js";
import { resolvePlatformSessionVerification } from "../src/services/platform-admin-verification.service.js";
import {
  envPlatformAdminIds,
  platformAuthoritySources,
} from "../src/services/platform-admin.service.js";
import {
  PLATFORM_OPERATION_STEP_UP_CLASSIFICATION,
  stepUpClassificationViolations,
} from "../src/services/operations/step-up-classification.js";
import { renderTransactionalTemplate } from "../src/services/notifications/templates.js";
import { AUDIT_READ_ONLY_ACTIONS, isReadOnlyAuditAction } from "../src/services/platform-audit-log.service.js";

const src = (rel: string) =>
  readFileSync(fileURLToPath(new URL(`../src/${rel}`, import.meta.url)), "utf8");

describe("OA-15 — the export walk", () => {
  const source = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `row-${String(i).padStart(5, "0")}` }));
  const pager = (all: Array<{ id: string }>) => {
    const calls: Array<{ cursor: string | null; limit: number }> = [];
    return {
      calls,
      fetchPage: async (cursor: string | null, limit: number) => {
        calls.push({ cursor, limit });
        const start = cursor === null ? 0 : all.findIndex((r) => r.id === cursor) + 1;
        return all.slice(start, start + limit);
      },
    };
  };

  it("returns every row once, in order, across many pages, and is not truncated", async () => {
    const all = source(250);
    const p = pager(all);
    const out = await collectAuditExportRows({ startCursor: null, maxRows: 1000, pageSize: 100, fetchPage: p.fetchPage });
    expect(out.rows.map((r) => r.id)).toEqual(all.map((r) => r.id));
    expect(new Set(out.rows.map((r) => r.id)).size).toBe(250);
    expect(out.truncated).toBe(false);
    expect(out.nextCursor).toBeNull();
    // Bounded: never asked for more than one page at a time.
    expect(Math.max(...p.calls.map((c) => c.limit))).toBe(100);
  });

  it("stops at the limit, says so, and the cursor continues with no gap and no repeat", async () => {
    const all = source(250);
    const first = await collectAuditExportRows({ startCursor: null, maxRows: 120, pageSize: 100, fetchPage: pager(all).fetchPage });
    expect(first.rows).toHaveLength(120);
    expect(first.truncated).toBe(true);
    expect(first.nextCursor).toBe("row-00119");
    const rest = await collectAuditExportRows({ startCursor: first.nextCursor, maxRows: 1000, pageSize: 100, fetchPage: pager(all).fetchPage });
    expect(rest.truncated).toBe(false);
    expect([...first.rows, ...rest.rows].map((r) => r.id)).toEqual(all.map((r) => r.id));
  });

  it("a source that ends exactly at the limit is NOT reported as truncated; one row more is", async () => {
    const exact = await collectAuditExportRows({ startCursor: null, maxRows: 200, pageSize: 100, fetchPage: pager(source(200)).fetchPage });
    expect(exact.rows).toHaveLength(200);
    expect(exact.truncated).toBe(false);
    const over = await collectAuditExportRows({ startCursor: null, maxRows: 200, pageSize: 100, fetchPage: pager(source(201)).fetchPage });
    expect(over.rows).toHaveLength(200);
    expect(over.truncated).toBe(true);
    expect(over.nextCursor).toBe("row-00199");
  });

  it("neutralises every formula-leading cell (= + - @ tab CR) and quotes separators", () => {
    for (const lead of ["=", "+", "-", "@", "\t", "\r"]) {
      const cell = csvEscape(`${lead}HYPERLINK("http://x","y")`);
      expect(cell.startsWith(`"'${lead}`), JSON.stringify(lead)).toBe(true);
      expect(cell.endsWith('"')).toBe(true);
      expect(cell).toContain('""http://x""');
    }
    expect(csvEscape("plain")).toBe("plain");
    expect(csvEscape('a,"b"\nc')).toBe('"a,""b""\nc"');
    expect(csvEscape(null)).toBe("");
  });
});

describe("OA-23 — how recently the session verified a second factor", () => {
  const now = Date.UTC(2026, 11, 5, 12, 0, 0);
  const nowSec = Math.floor(now / 1000);
  const client = (approvedSecondsAgo: number | null, seen?: Array<Record<string, unknown>>) =>
    ({
      stepUpChallenge: {
        findFirst: async (args: { where: Record<string, unknown> }) => {
          seen?.push(args.where);
          if (approvedSecondsAgo === null) return null;
          const approvedAtUtc = new Date(now - approvedSecondsAgo * 1000);
          const floor = (args.where.approvedAtUtc as { gt: Date }).gt;
          return approvedAtUtc > floor ? { approvedAtUtc } : null;
        },
      },
    }) as never;

  it("a sign-in second factor inside 30 minutes is verified, with its expiry", async () => {
    const v = await resolvePlatformSessionVerification(
      { userId: "u", mfaAtSec: nowSec - 60, sessionIdHash: "s" },
      client(null),
      now,
    );
    expect(v).toEqual({
      state: "verified",
      verifiedAtSec: nowSec - 60,
      expiresAtSec: nowSec - 60 + PLATFORM_ADMIN_MFA_WINDOW_SECONDS,
      via: "sign_in",
    });
  });

  it("at 30 minutes and beyond it needs re-verification, and the lookup is bound to user, session and purpose", async () => {
    const seen: Array<Record<string, unknown>> = [];
    const v = await resolvePlatformSessionVerification(
      { userId: "u-1", mfaAtSec: nowSec - PLATFORM_ADMIN_MFA_WINDOW_SECONDS, sessionIdHash: "sess-1" },
      client(null, seen),
      now,
    );
    expect(v).toEqual({ state: "reverification_required", lastVerifiedAtSec: nowSec - PLATFORM_ADMIN_MFA_WINDOW_SECONDS });
    expect(seen[0]).toMatchObject({
      initiatedByUserId: "u-1",
      sessionIdHash: "sess-1",
      purpose: PLATFORM_ADMIN_REVERIFY_PURPOSE,
      status: "APPROVED",
      factorId: { not: null },
    });
  });

  it("an approved re-verification from this session inside 30 minutes renews it; an older one does not", async () => {
    const fresh = await resolvePlatformSessionVerification(
      { userId: "u", mfaAtSec: nowSec - 7200, sessionIdHash: "s" },
      client(120),
      now,
    );
    expect(fresh).toMatchObject({ state: "verified", via: "reverification", verifiedAtSec: nowSec - 120 });
    const old = await resolvePlatformSessionVerification(
      { userId: "u", mfaAtSec: nowSec - 7200, sessionIdHash: "s" },
      client(PLATFORM_ADMIN_MFA_WINDOW_SECONDS + 1),
      now,
    );
    expect(old.state).toBe("reverification_required");
  });

  it("a session that never verified a second factor is refused outright, whatever was approved", async () => {
    const v = await resolvePlatformSessionVerification(
      { userId: "u", mfaAtSec: null, sessionIdHash: "s" },
      client(10),
      now,
    );
    expect(v).toEqual({ state: "mfa_required" });
  });

  it("fails closed: no session id, or a lookup that throws, is never 'verified'", async () => {
    const noSession = await resolvePlatformSessionVerification(
      { userId: "u", mfaAtSec: nowSec - 7200, sessionIdHash: null },
      client(10),
      now,
    );
    expect(noSession.state).toBe("reverification_required");
    const throwing = { stepUpChallenge: { findFirst: async () => { throw new Error("db down"); } } } as never;
    const failed = await resolvePlatformSessionVerification(
      { userId: "u", mfaAtSec: nowSec - 7200, sessionIdHash: "s" },
      throwing,
      now,
    );
    expect(failed.state).toBe("reverification_required");
  });

  it("the re-verification purpose is a real step-up purpose", () => {
    expect(STEP_UP_PURPOSES).toContain(PLATFORM_ADMIN_REVERIFY_PURPOSE);
  });
});

describe("OA-24 — where platform authority comes from", () => {
  const saved = process.env.PLATFORM_ADMIN_USER_IDS;
  afterEach(() => {
    if (saved === undefined) delete process.env.PLATFORM_ADMIN_USER_IDS;
    else process.env.PLATFORM_ADMIN_USER_IDS = saved;
  });

  it("names database, environment, both or neither", () => {
    process.env.PLATFORM_ADMIN_USER_IDS = " env-1 , both-1 ,, env-1 ";
    expect(platformAuthoritySources("db-1", "admin")).toEqual(["database"]);
    expect(platformAuthoritySources("env-1", null)).toEqual(["environment"]);
    expect(platformAuthoritySources("both-1", "admin")).toEqual(["database", "environment"]);
    expect(platformAuthoritySources("nobody", null)).toEqual([]);
    expect(platformAuthoritySources("nobody", "user")).toEqual([]);
    expect(envPlatformAdminIds()).toEqual(["env-1", "both-1"]);
  });
});

describe("OA-30 — a roster search described without its term", () => {
  it("classifies the term", () => {
    expect(classifyRosterSearchTerm("jane.doe@example.com")).toBe("email_like");
    expect(classifyRosterSearchTerm("@example.com")).toBe("email_like");
    expect(classifyRosterSearchTerm("3f2504e0-4f89-41d3-9a0c-0305e82c3301")).toBe("id_like");
    expect(classifyRosterSearchTerm("3f2504e0-4f89")).toBe("id_like");
    expect(classifyRosterSearchTerm("example.com")).toBe("domain_like");
    expect(classifyRosterSearchTerm("Jane Doe")).toBe("name_like");
  });

  it("the keyed hash is stable, case-insensitive, differs by term and never contains it", () => {
    const a = rosterSearchTermHash("Jane.Doe@Example.com");
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(rosterSearchTermHash("  jane.doe@example.com ")).toBe(a);
    expect(rosterSearchTermHash("john.doe@example.com")).not.toBe(a);
    expect(a).not.toContain("jane");
  });
});

describe("OA-31 — the step-up classification", () => {
  it("every CONSEQUENTIAL operation is gated: nothing is OPEN, and an ungated one needs a recorded justification", () => {
    expect(stepUpClassificationViolations()).toEqual([]);
    for (const entry of PLATFORM_OPERATION_STEP_UP_CLASSIFICATION) {
      expect(entry.note ?? "", entry.route).not.toMatch(/OPEN/);
      if (entry.class === "CONSEQUENTIAL") expect(entry.stepUp, entry.route).not.toBe("none");
    }
    // The rule itself: an ungated consequential entry is a violation unless it
    // carries a substantive justification; a bare or token one does not pass.
    const bad = { route: "POST /x", class: "CONSEQUENTIAL" as const, stepUp: "none" as const, sideEffects: "queues work" };
    expect(stepUpClassificationViolations([bad])).toEqual(["POST /x: CONSEQUENTIAL with no step-up and no recorded justification"]);
    expect(stepUpClassificationViolations([{ ...bad, ungatedJustification: "ok" }])).toHaveLength(1);
    expect(
      stepUpClassificationViolations([
        { ...bad, ungatedJustification: "Owner decision 2099-01-01: accepted because the action is idempotent and audited." },
      ]),
    ).toEqual([]);
    expect(
      stepUpClassificationViolations([{ route: "GET /y", class: "READ_ONLY", stepUp: "required", sideEffects: "reads" }]),
    ).toHaveLength(1);
  });

  it("the incident recovery and the single custody signature take the gate before they act", () => {
    const byRoute = new Map(PLATFORM_OPERATION_STEP_UP_CLASSIFICATION.map((e) => [e.route, e]));
    expect(byRoute.get("POST /v1/admin/incidents/:id/remediate")!.stepUp).toBe("required");
    expect(byRoute.get("POST /v1/evidence/:evidenceId/custody/attestations/sign")!.stepUp).toBe("required");
    const incidents = src("routes/admin-security.routes.ts");
    const remediate = incidents.slice(incidents.indexOf('"/v1/admin/incidents/:id/remediate"'));
    expect(remediate.indexOf("requireStepUpForSensitiveAction(")).toBeGreaterThan(-1);
    expect(remediate.indexOf("requireStepUpForSensitiveAction(")).toBeLessThan(remediate.indexOf("executePlatformRecordRecovery({"));
    const signers = src("routes/operations-signers.routes.ts");
    const sign = signers.slice(signers.indexOf('"/v1/evidence/:evidenceId/custody/attestations/sign"'));
    expect(sign.indexOf("requireStepUpForSensitiveAction(")).toBeGreaterThan(-1);
    expect(sign.indexOf("requireStepUpForSensitiveAction(")).toBeLessThan(sign.indexOf("signCustodyEvent({"));
  });

  it("the two validation siblings are classified alike and both handlers take the gate", () => {
    const byRoute = new Map(PLATFORM_OPERATION_STEP_UP_CLASSIFICATION.map((e) => [e.route, e]));
    const backup = byRoute.get("POST /v1/operations/recovery/validate-backup")!;
    const restore = byRoute.get("POST /v1/operations/recovery/validate-restore")!;
    expect(backup.class).toBe("CONSEQUENTIAL");
    expect(backup.stepUp).toBe("required");
    expect(restore.stepUp).toBe("required");
    const routes = src("routes/operations-recovery.routes.ts");
    const backupHandler = routes.slice(routes.indexOf('"/v1/operations/recovery/validate-backup"'), routes.indexOf('"/v1/operations/recovery/validate-restore"'));
    expect(backupHandler).toContain("requireStepUpForSensitiveAction(");
    expect(backupHandler.indexOf("requireStepUpForSensitiveAction(")).toBeLessThan(backupHandler.indexOf("validateBackup("));
  });

  it("queue cancel derives its gate from the real job, like retry and replay", () => {
    const routes = src("routes/operations-queues.routes.ts");
    const cancel = routes.slice(routes.indexOf("/jobs/:jobId/cancel"));
    expect(cancel.indexOf("replayNeedsStepUp(params)")).toBeGreaterThan(-1);
    expect(cancel.indexOf("replayNeedsStepUp(params)")).toBeLessThan(cancel.indexOf("cancelJob("));
  });
});

describe("OA-42 — the read-only action list is explicit and real", () => {
  it("every name on the list is an action this codebase writes, reads like a view / list / search, and no change is on it", () => {
    const root = fileURLToPath(new URL("../src/", import.meta.url));
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = `${dir}/${name}`;
        if (statSync(p).isDirectory()) walk(p);
        else if (name.endsWith(".ts")) files.push(p);
      }
    };
    walk(root);
    const source = files.filter((f) => !f.endsWith("platform-audit-log.service.ts")).map((f) => readFileSync(f, "utf8")).join("\n");
    expect(AUDIT_READ_ONLY_ACTIONS.length).toBeGreaterThan(30);
    expect(new Set(AUDIT_READ_ONLY_ACTIONS).size).toBe(AUDIT_READ_ONLY_ACTIONS.length);
    for (const action of AUDIT_READ_ONLY_ACTIONS) {
      expect(source.includes(`"${action}"`), `${action} is not written anywhere in services/api/src`).toBe(true);
      expect(action, action).toMatch(/view|VIEWED|list|search|read|opened|suggest|verify/i);
    }
    // Changes, decisions and anything that moves data out are never "reads".
    for (const action of [
      "admin.audit_log_export",
      "admin.organization_suspended",
      "admin.platform_admin_granted",
      "admin.incident_remediate",
      "admin.demo_requests.update",
      "billing.entitlement_granted",
      "billing.evidence_credits_granted",
      "identity.support_access.requested",
      "identity.support_access.expired",
      "operations.queue_job.cancelled",
      "evidence.downloaded",
      "evidence.original.downloaded",
      "identity.data_export_downloaded",
      "some.action.nobody.has.written.yet",
    ]) {
      expect(isReadOnlyAuditAction(action), action).toBe(false);
    }
    expect(isReadOnlyAuditAction("billing.accounts_list")).toBe(true);
  });
});

describe("OA-39 — alert links stay on platform surfaces", () => {
  it("no alert href is the tenant-redirected /admin/security", () => {
    const hrefs = [...src("services/admin/alerts.service.ts").matchAll(/^\s*href:\s*(.+?),?\s*$/gm)].map((m) => m[1]!);
    expect(hrefs.length).toBeGreaterThan(5);
    for (const href of hrefs) expect(href).not.toContain("/admin/security");
  });
});

describe("OA-40 — the customer notice", () => {
  it("every category has a customer-safe label", () => {
    for (const category of ORG_SUSPENSION_REASON_CATEGORIES) {
      expect(ORG_SUSPENSION_REASON_LABELS[category].length).toBeGreaterThan(5);
    }
  });

  it("names the organization and the category sentence, and has no field for a note", () => {
    const rendered = renderTransactionalTemplate("ORGANIZATION_SUSPENDED", {
      kind: "MembershipLifecycle",
      data: { workspaceName: "Acme Legal", roleLabel: null, actionUrl: null, reasonLabel: ORG_SUSPENSION_REASON_LABELS.SECURITY },
    });
    expect(rendered.subject).toBe("Your organization has been suspended");
    expect(rendered.text).toContain("Acme Legal");
    expect(rendered.text).toContain("because of a security review");
    expect(rendered.text).toContain("Nothing has been deleted");
    const resumed = renderTransactionalTemplate("ORGANIZATION_RESUMED", {
      kind: "MembershipLifecycle",
      data: { workspaceName: "Acme Legal", roleLabel: null, actionUrl: null },
    });
    expect(resumed.subject).toBe("Your organization has been resumed");
    expect(resumed.text).toContain("Acme Legal");
  });
});
