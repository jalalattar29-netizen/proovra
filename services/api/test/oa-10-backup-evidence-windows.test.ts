/**
 * OA-10 / OA-47 — backup green requires CURRENT recorded evidence.
 *
 * The launch gate (`databaseBackupLaunchActionRequired`, which System health
 * paints green from) cleared whenever a backup date and a drill date existed —
 * of any age, and including dates typed into the environment — while the
 * 48-hour and 35-day windows only fed the `databaseBackup` label.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/services/operations/object-lock-status.service.js", () => ({
  getObjectLockStatus: vi.fn(async () => ({
    mode: "disabled" as const,
    checkedAtUtc: new Date().toISOString(),
  })),
}));
vi.mock("../src/runtime/runtime-readiness.js", () => ({
  runReadinessCheck: vi.fn(async () => ({
    status: "HEALTHY" as const,
    ranAtUtc: new Date().toISOString(),
    durationMs: 1,
    requestId: null,
    subsystems: [],
  })),
}));
vi.mock("../src/runtime/schema-validation.js", () => ({
  runSchemaValidation: vi.fn(async () => ({
    status: "healthy" as const,
    checked: 1,
    driftFingerprint: "none",
    failures: [],
  })),
}));

import {
  BACKUP_MAX_AGE_HOURS,
  KNOWN_LIMITATIONS,
  RESTORE_DRILL_MAX_AGE_HOURS,
  computeReadinessPosture,
} from "../src/services/operations/readiness-posture.service.js";

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

type Ages = { backup?: number | "throw"; offhost?: number; drill?: number };

/** A prisma fake holding at most one SUCCEEDED record per kind, by age in ms. */
function prismaWith(ages: Ages) {
  const byKind: Record<string, number | "throw" | undefined> = {
    DATABASE_BACKUP: ages.backup,
    OFFHOST_COPY: ages.offhost,
    RESTORE_DRILL: ages.drill,
  };
  return {
    platformBackupRecord: {
      findFirst: async (args: { where: { kind: string; outcome: string } }) => {
        expect(args.where.outcome).toBe("SUCCEEDED");
        const age = byKind[args.where.kind];
        if (age === "throw") throw new Error("relation does not exist");
        return age === undefined ? null : { recordedAtUtc: new Date(Date.now() - age) };
      },
    },
  } as never;
}

const ENV = [
  "DATABASE_URL",
  "DATABASE_BACKUP_PROVIDER",
  "DATABASE_BACKUP_LAST_VERIFIED_AT",
  "DATABASE_RESTORE_TESTED_AT",
] as const;

describe("OA-10 — backup green applies the 48-hour and 35-day windows", () => {
  const saved: Record<string, string | undefined> = {};
  beforeEach(() => {
    for (const k of ENV) {
      saved[k] = process.env[k];
      delete process.env[k];
    }
    process.env.DATABASE_URL = "postgres://x";
  });
  afterEach(() => {
    for (const k of ENV) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it("the windows are the documented ones", () => {
    expect(BACKUP_MAX_AGE_HOURS).toBe(48);
    expect(RESTORE_DRILL_MAX_AGE_HOURS).toBe(35 * 24);
  });

  it("recent backup + off-host copy + drill → the gate clears, each fact healthy from a recorded run", async () => {
    const p = await computeReadinessPosture(prismaWith({ backup: HOUR, offhost: HOUR, drill: 7 * DAY }));
    expect(p.backup.databaseBackup).toBe("restore_verified");
    expect(p.backup.databaseBackupLaunchActionRequired).toBe(false);
    const e = p.backup.databaseBackupEvidence;
    for (const fact of [e.verifiedBackup, e.offHostCopy, e.restoreDrill]) {
      expect(fact.state).toBe("healthy");
      expect(fact.source).toBe("recorded_run");
      expect(fact.recordedAtUtc).not.toBeNull();
    }
  });

  it("a backup older than 48 hours does NOT clear the gate, and is reported stale with its date", async () => {
    const p = await computeReadinessPosture(prismaWith({ backup: 49 * HOUR, offhost: HOUR, drill: DAY }));
    expect(p.backup.databaseBackupLaunchActionRequired).toBe(true);
    expect(p.backup.databaseBackup).toBe("backup_recorded");
    expect(p.backup.databaseBackupEvidence.verifiedBackup.state).toBe("stale");
    // The old date is still shown — as old, not as green.
    expect(p.backup.databaseBackupLastVerifiedAtUtc).not.toBeNull();
  });

  it("a restore drill older than 35 days does NOT clear the gate", async () => {
    const p = await computeReadinessPosture(prismaWith({ backup: HOUR, offhost: HOUR, drill: 36 * DAY }));
    expect(p.backup.databaseBackupLaunchActionRequired).toBe(true);
    expect(p.backup.databaseBackupEvidence.restoreDrill.state).toBe("stale");
    expect(p.backup.databaseBackupEvidence.verifiedBackup.state).toBe("healthy");
  });

  it("a missing off-host copy does NOT clear the gate", async () => {
    const p = await computeReadinessPosture(prismaWith({ backup: HOUR, drill: DAY }));
    expect(p.backup.databaseBackupLaunchActionRequired).toBe(true);
    expect(p.backup.databaseBackupEvidence.offHostCopy.state).toBe("not_measured");
  });

  it("a recorded backup with NO recorded drill is not made 'restore tested' by a configured date", async () => {
    process.env.DATABASE_RESTORE_TESTED_AT = new Date(Date.now() - DAY).toISOString();
    const p = await computeReadinessPosture(prismaWith({ backup: HOUR, offhost: HOUR }));
    expect(p.backup.databaseBackupLaunchActionRequired).toBe(true);
    expect(p.backup.databaseRestoreTestedAtUtc).toBeNull();
    expect(p.backup.databaseBackupEvidence.restoreDrill.state).toBe("not_measured");
    expect(p.backup.databaseBackupEvidence.restoreDrill.recordedAtUtc).toBeNull();
    // The declaration is reported — as a declaration.
    expect(p.backup.databaseBackupEvidence.configurationAssertion.restoreTestedAtUtc).not.toBeNull();
    expect(p.backup.databaseBackupEvidence.configurationAssertion.note).toMatch(/never counts/);
  });

  it("unreadable records are 'unavailable', not 'none recorded' and not green", async () => {
    const p = await computeReadinessPosture(prismaWith({ backup: "throw" }));
    expect(p.backup.databaseBackupEvidence.verifiedBackup.state).toBe("unavailable");
    expect(p.backup.databaseBackupLaunchActionRequired).toBe(true);
    expect(p.backup.databaseBackupReason).toMatch(/could not be read/);
  });

  it("the restore-drill fact says what a drill is: a scratch restore, not a production restore", async () => {
    const p = await computeReadinessPosture(prismaWith({ backup: HOUR, offhost: HOUR, drill: DAY }));
    expect(p.backup.databaseBackupEvidence.restoreDrill.proves).toMatch(/scratch database/);
    expect(p.backup.databaseBackupEvidence.restoreDrill.proves).toMatch(/Production was not replaced/);
    expect(p.backup.databaseBackupEvidence.verifiedBackup.proves).toMatch(/does not prove the dump can be restored/);
  });
});

describe("OA-47 — provider known/unknown from actual configuration; limitation text matches the repo", () => {
  const saved: Record<string, string | undefined> = {};
  beforeEach(() => {
    for (const k of ENV) {
      saved[k] = process.env[k];
      delete process.env[k];
    }
    process.env.DATABASE_URL = "postgres://user:hunter2@db.internal/app";
  });
  afterEach(() => {
    for (const k of ENV) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it("recorded runs make the provider known without any declaration", async () => {
    const p = await computeReadinessPosture(prismaWith({ backup: HOUR }));
    const provider = p.backup.databaseBackupEvidence.provider;
    expect(provider.known).toBe(true);
    expect(provider.source).toBe("recorded_runs");
    expect(provider.name).toMatch(/Repository backup services/);
  });

  it("a declared provider with no recorded run is known by declaration only", async () => {
    process.env.DATABASE_BACKUP_PROVIDER = "Neon PITR";
    const p = await computeReadinessPosture(prismaWith({}));
    const provider = p.backup.databaseBackupEvidence.provider;
    expect(provider).toMatchObject({ known: true, name: "Neon PITR", source: "operator_declaration" });
    expect(p.backup.databaseBackupLaunchActionRequired).toBe(true);
  });

  it("nothing recorded and nothing declared → unknown, with no credentials in the payload", async () => {
    const p = await computeReadinessPosture(prismaWith({}));
    expect(p.backup.databaseBackupEvidence.provider).toMatchObject({ known: false, name: null, source: "none" });
    const serialized = JSON.stringify(p);
    expect(serialized).not.toContain("hunter2");
    expect(serialized).not.toContain("db.internal");
  });

  it("the limitation no longer denies the backup scripts the repository has", () => {
    const joined = KNOWN_LIMITATIONS.join(" ");
    expect(joined).not.toMatch(/No repository-level automated database backup/);
    expect(joined).not.toMatch(/no pg_dump/);
    expect(joined).toMatch(/restore drill restores the newest dump into a scratch database/);
  });
});
