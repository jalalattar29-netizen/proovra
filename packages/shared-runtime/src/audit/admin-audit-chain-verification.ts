/**
 * W4 (PRA-B-07/08/09, 2026-12-07) — ADMIN AUDIT-CHAIN VERIFICATION, RECORDED.
 *
 * The chain was verified only on demand, from the console, and mostly over the
 * newest 1,000 rows; the alert rule read the newest such check, so one partial
 * pass turned the CRITICAL rule green and a later partial pass hid an earlier
 * break. This module is the one verifier and its durable record
 * (`audit_chain_verifications`):
 *
 *   - FULL runs walk the chain from its first row, in keyset pages (bounded
 *     memory), up to a BOUNDARY: the head snapshotted when the run started.
 *     Appends are serialised by the chain lock and get a strictly increasing
 *     `createdAt` (admin-audit-chain.ts, ET-CUS-05), so every row appended
 *     after the snapshot sorts after the boundary and is outside the run. A
 *     concurrent append can therefore never read as a break.
 *   - Each page is a checkpoint (cursor row, its hash, rows verified). A run
 *     that is interrupted — the tick's page budget, a crash, a lost lease, a
 *     failed read — is resumed from it with the SAME boundary.
 *   - Scheduled runs are leased in the row itself: at most one leased RUNNING
 *     run exists (partial unique index), every checkpoint is a conditional
 *     update on `lease_holder`, and a holder whose lease was taken over stops
 *     at its next page instead of writing over the new holder's progress.
 *   - PARTIAL (tail) runs are recorded as PARTIAL. They can find a break; they
 *     can never show the whole chain valid.
 *
 * Read-only over `admin_audit_logs`. The caller appends its own audit record,
 * if any, AFTER the run finished — outside the boundary it verified.
 */
import type { AuditChainVerification, Prisma, PrismaClient } from "@prisma/client";

import { canonicalJsonForAuditHash, computeAuditLogChainHash } from "./admin-audit-chain.js";

/** The event-contract version assumed for historical rows written without one. */
const DEFAULT_EVENT_VERSION = 2;

/** Exactly the columns a chain hash binds. Omitting one would fail every row. */
// This verifier resumes its own leased, checkpointed runs.
export const RECOVERED_WORK_TYPES = ["AUDIT_CHAIN_VERIFICATION"] as const;

export const ADMIN_AUDIT_VERIFY_SELECT = {
  id: true,
  userId: true,
  action: true,
  category: true,
  severity: true,
  source: true,
  outcome: true,
  resourceType: true,
  resourceId: true,
  organizationId: true,
  workspaceId: true,
  requestId: true,
  actorType: true,
  actorDisplay: true,
  actorAuthority: true,
  targetDisplay: true,
  previousState: true,
  requestedState: true,
  resultingState: true,
  reasonCode: true,
  eventVersion: true,
  metadata: true,
  hash: true,
  prevHash: true,
  chainVersion: true,
  createdAt: true,
} as const;

export type AdminAuditVerifyRow = {
  id: string;
  userId: string | null;
  action: string;
  category: string | null;
  severity: string | null;
  source: string | null;
  outcome: string | null;
  resourceType: string | null;
  resourceId: string | null;
  organizationId: string | null;
  workspaceId: string | null;
  requestId: string | null;
  actorType: string | null;
  actorDisplay: string | null;
  actorAuthority: string | null;
  targetDisplay: string | null;
  previousState: string | null;
  requestedState: string | null;
  resultingState: string | null;
  reasonCode: string | null;
  eventVersion: number | null;
  metadata: unknown;
  hash: string;
  prevHash: string | null;
  chainVersion: number;
  createdAt: Date;
};

/** The hash a row must carry, computed with the algorithm of its own chainVersion. */
export function expectedAdminAuditRowHash(row: AdminAuditVerifyRow, previousHash: string | null): string {
  const metadataCanonical = canonicalJsonForAuditHash(row.metadata);
  const createdAtIso = row.createdAt.toISOString();
  if (row.chainVersion === 4) {
    return computeAuditLogChainHash({
      chainVersion: 4,
      userId: row.userId,
      action: row.action,
      category: row.category,
      severity: row.severity,
      source: row.source,
      outcome: row.outcome,
      resourceType: row.resourceType,
      resourceId: row.resourceId,
      organizationId: row.organizationId ?? null,
      workspaceId: row.workspaceId ?? null,
      requestId: row.requestId,
      actorType: row.actorType ?? null,
      actorDisplay: row.actorDisplay ?? null,
      actorAuthority: row.actorAuthority ?? null,
      targetDisplay: row.targetDisplay ?? null,
      previousState: row.previousState ?? null,
      requestedState: row.requestedState ?? null,
      resultingState: row.resultingState ?? null,
      reasonCode: row.reasonCode ?? null,
      eventVersion: row.eventVersion ?? DEFAULT_EVENT_VERSION,
      metadataCanonical,
      createdAtIso,
      prevHash: previousHash,
    });
  }
  if (row.chainVersion === 3) {
    return computeAuditLogChainHash({
      chainVersion: 3,
      userId: row.userId,
      action: row.action,
      category: row.category,
      severity: row.severity,
      source: row.source,
      outcome: row.outcome,
      resourceType: row.resourceType,
      resourceId: row.resourceId,
      organizationId: row.organizationId ?? null,
      workspaceId: row.workspaceId ?? null,
      requestId: row.requestId,
      metadataCanonical,
      createdAtIso,
      prevHash: previousHash,
    });
  }
  if (row.chainVersion === 2) {
    return computeAuditLogChainHash({
      chainVersion: 2,
      userId: row.userId,
      action: row.action,
      category: row.category,
      severity: row.severity,
      source: row.source,
      outcome: row.outcome,
      resourceType: row.resourceType,
      resourceId: row.resourceId,
      requestId: row.requestId,
      metadataCanonical,
      createdAtIso,
      prevHash: previousHash,
    });
  }
  return computeAuditLogChainHash({
    chainVersion: 1,
    userId: row.userId,
    action: row.action,
    metadataCanonical,
    createdAtIso,
    prevHash: previousHash,
  });
}

export type AuditChainBreakReason = "prev_hash_mismatch" | "hash_mismatch";

export type AuditChainBreak = {
  /** 1-based position in the walked order (null when a tail check cannot say). */
  position: number | null;
  rowId: string;
  createdAt: Date;
  reason: AuditChainBreakReason;
};

/**
 * Verify ordered rows starting from `previousHash`. `rowsBefore` is how many
 * rows precede the first one (for the break's position), or null if unknown.
 */
export function verifyAdminAuditRows(
  rows: ReadonlyArray<AdminAuditVerifyRow>,
  previousHash: string | null,
  rowsBefore: number | null,
): { valid: true; lastHash: string | null } | { valid: false; break: AuditChainBreak } {
  let prev = previousHash;
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i]!;
    const position = rowsBefore === null ? null : rowsBefore + i + 1;
    if (row.prevHash !== prev) {
      return { valid: false, break: { position, rowId: row.id, createdAt: row.createdAt, reason: "prev_hash_mismatch" } };
    }
    if (expectedAdminAuditRowHash(row, prev) !== row.hash) {
      return { valid: false, break: { position, rowId: row.id, createdAt: row.createdAt, reason: "hash_mismatch" } };
    }
    prev = row.hash;
  }
  return { valid: true, lastHash: prev };
}

// ---------------------------------------------------------------------------
// Keyset reads over (createdAt, id) — the chain order the appender writes.
// ---------------------------------------------------------------------------

export type ChainPosition = { id: string; createdAt: Date };
export type ChainHead = ChainPosition & { hash: string };

type AuditLogReader = Pick<PrismaClient, "adminAuditLog">;

function afterClause(p: ChainPosition): Prisma.AdminAuditLogWhereInput {
  return { OR: [{ createdAt: { gt: p.createdAt } }, { createdAt: p.createdAt, id: { gt: p.id } }] };
}
function atOrBeforeClause(p: ChainPosition): Prisma.AdminAuditLogWhereInput {
  return { OR: [{ createdAt: { lt: p.createdAt } }, { createdAt: p.createdAt, id: { lte: p.id } }] };
}
function beforeClause(p: ChainPosition): Prisma.AdminAuditLogWhereInput {
  return { OR: [{ createdAt: { lt: p.createdAt } }, { createdAt: p.createdAt, id: { lt: p.id } }] };
}

/** The current chain head, or null for an empty chain. */
export async function readAdminAuditChainHead(db: AuditLogReader): Promise<ChainHead | null> {
  const head = await db.adminAuditLog.findFirst({
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, createdAt: true, hash: true },
  });
  return head ? { id: head.id, createdAt: head.createdAt, hash: head.hash } : null;
}

export type AdminAuditPageReader = (
  after: ChainPosition | null,
  boundary: ChainPosition,
  limit: number,
) => Promise<AdminAuditVerifyRow[]>;

/** One page in chain order: after `after` (exclusive), up to `boundary` (inclusive). */
export function prismaAdminAuditPageReader(db: AuditLogReader): AdminAuditPageReader {
  return async (after, boundary, limit) =>
    (await db.adminAuditLog.findMany({
      where: { AND: [...(after ? [afterClause(after)] : []), atOrBeforeClause(boundary)] },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: limit,
      select: ADMIN_AUDIT_VERIFY_SELECT,
    })) as AdminAuditVerifyRow[];
}

export type ChainWalkState = {
  /** The last verified row (null before the first page). */
  cursor: ChainHead | null;
  first: ChainPosition | null;
  rowsVerified: number;
};

export type ChainWalkOutcome =
  | { outcome: "complete"; state: ChainWalkState }
  | { outcome: "broken"; state: ChainWalkState; break: AuditChainBreak }
  /** The page budget for this call was spent; resume from `state`. */
  | { outcome: "paused"; state: ChainWalkState }
  /** `onCheckpoint` refused (the lease was lost); nothing more was written. */
  | { outcome: "stopped"; state: ChainWalkState };

/**
 * Walk the chain from `state` up to `boundary`, page by page. Between pages the
 * event loop is yielded, so a long walk never starves the worker's other work.
 */
export async function walkAdminAuditChain(input: {
  readPage: AdminAuditPageReader;
  boundary: ChainPosition;
  state: ChainWalkState;
  pageSize: number;
  maxPages: number;
  /** Called after each verified page; returning false stops the walk. */
  onCheckpoint?: (state: ChainWalkState) => Promise<boolean>;
}): Promise<ChainWalkOutcome> {
  let state = { ...input.state };
  for (let page = 0; page < input.maxPages; page += 1) {
    const rows = await input.readPage(state.cursor, input.boundary, input.pageSize);
    if (rows.length === 0) return { outcome: "complete", state };
    const verdict = verifyAdminAuditRows(rows, state.cursor?.hash ?? null, state.rowsVerified);
    if (!verdict.valid) {
      const verifiedHere = (verdict.break.position ?? state.rowsVerified + 1) - state.rowsVerified - 1;
      const lastGood = verifiedHere > 0 ? rows[verifiedHere - 1]! : null;
      const first = state.first ?? (rows[0] ? { id: rows[0].id, createdAt: rows[0].createdAt } : null);
      return {
        outcome: "broken",
        break: verdict.break,
        state: {
          first,
          rowsVerified: state.rowsVerified + verifiedHere,
          cursor: lastGood ? { id: lastGood.id, createdAt: lastGood.createdAt, hash: lastGood.hash } : state.cursor,
        },
      };
    }
    const last = rows[rows.length - 1]!;
    state = {
      first: state.first ?? { id: rows[0]!.id, createdAt: rows[0]!.createdAt },
      rowsVerified: state.rowsVerified + rows.length,
      cursor: { id: last.id, createdAt: last.createdAt, hash: last.hash },
    };
    if (input.onCheckpoint && !(await input.onCheckpoint(state))) return { outcome: "stopped", state };
    if (rows.length < input.pageSize) return { outcome: "complete", state };
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  return { outcome: "paused", state };
}

// ---------------------------------------------------------------------------
// The durable record
// ---------------------------------------------------------------------------

export const AUDIT_CHAIN_VERIFICATION_TABLE = "audit_chain_verifications";

export type AuditChainCoverage = "FULL" | "PARTIAL";
export type AuditChainVerificationStatus = "RUNNING" | "VALID" | "BROKEN" | "FAILED";

type VerificationDb = Pick<PrismaClient, "adminAuditLog" | "auditChainVerification">;
type VerificationRow = AuditChainVerification;

export const AUDIT_CHAIN_VERIFY_DEFAULTS = {
  pageSize: 500,
  maxPagesPerTick: 400,
  leaseTtlMs: 15 * 60 * 1000,
  /** A new scheduled FULL run starts when the newest finished one is this old. */
  everyMs: 12 * 60 * 60 * 1000,
  /** After a run that ended FAILED, the next one starts this much later. */
  retryAfterFailureMs: 60 * 60 * 1000,
  /** Failed attempts (resumed from the checkpoint) before a run ends FAILED. */
  maxFailures: 3,
} as const;

function clampInt(v: number | undefined, fallback: number, min: number, max: number): number {
  if (v === undefined || !Number.isFinite(v)) return fallback;
  return Math.min(Math.max(Math.floor(v), min), max);
}

/** A bounded, credential-free description of a failure. */
export function describeVerifierFailure(err: unknown): string {
  const e = err as { code?: unknown; name?: unknown; message?: unknown } | null;
  const code = typeof e?.code === "string" ? e.code : typeof e?.name === "string" ? e.name : "Error";
  const message = typeof e?.message === "string" ? e.message.replace(/\s+/g, " ") : String(err);
  // Connection strings never belong in a stored reason.
  return `${code}: ${message.replace(/[a-z]+:\/\/\S+/gi, "[url]")}`.slice(0, 200);
}

function stateOf(row: VerificationRow): ChainWalkState {
  return {
    cursor:
      row.cursorRowId && row.cursorCreatedAt && row.cursorHash
        ? { id: row.cursorRowId, createdAt: row.cursorCreatedAt, hash: row.cursorHash }
        : null,
    first: row.firstRowId && row.firstRowCreatedAt ? { id: row.firstRowId, createdAt: row.firstRowCreatedAt } : null,
    rowsVerified: row.rowsVerified,
  };
}

function checkpointData(state: ChainWalkState) {
  return {
    cursorRowId: state.cursor?.id ?? null,
    cursorCreatedAt: state.cursor?.createdAt ?? null,
    cursorHash: state.cursor?.hash ?? null,
    firstRowId: state.first?.id ?? null,
    firstRowCreatedAt: state.first?.createdAt ?? null,
    rowsVerified: state.rowsVerified,
  };
}

function isUniqueViolation(err: unknown): boolean {
  return (err as { code?: unknown } | null)?.code === "P2002";
}

export type AuditChainVerificationTickOptions = {
  /** This worker's identity, recorded as the lease holder. */
  holder: string;
  now?: () => Date;
  pageSize?: number;
  maxPagesPerTick?: number;
  leaseTtlMs?: number;
  everyMs?: number;
  retryAfterFailureMs?: number;
  maxFailures?: number;
  /** Instrumentation / test seam: replaces the Prisma page reader. */
  readPage?: AdminAuditPageReader;
  /** Instrumentation / test seam: called after each durable checkpoint. */
  afterCheckpoint?: (state: ChainWalkState) => Promise<void>;
};

export type AuditChainVerificationTickResult =
  | { ran: false; reason: "not_due" | "held" }
  | {
      ran: true;
      verificationId: string;
      status: AuditChainVerificationStatus;
      rowsVerified: number;
      /** RUNNING because the page budget was spent; the next tick resumes. */
      paused: boolean;
      /** RUNNING because another holder took the lease over. */
      leaseLost: boolean;
      /** RUNNING (to be retried) or FAILED: what went wrong. */
      failure: string | null;
      /** Set when this tick finished the run (VALID or BROKEN). */
      finished: VerificationRow | null;
    };

/**
 * One scheduled tick: resume the leased run, or start a new FULL run when one
 * is due. Never throws for a verification failure — it is recorded.
 */
export async function runScheduledAuditChainVerification(
  db: VerificationDb,
  options: AuditChainVerificationTickOptions,
): Promise<AuditChainVerificationTickResult> {
  const now = options.now ?? (() => new Date());
  const pageSize = clampInt(options.pageSize, AUDIT_CHAIN_VERIFY_DEFAULTS.pageSize, 1, 5000);
  const maxPages = clampInt(options.maxPagesPerTick, AUDIT_CHAIN_VERIFY_DEFAULTS.maxPagesPerTick, 1, 100_000);
  const leaseTtlMs = clampInt(options.leaseTtlMs, AUDIT_CHAIN_VERIFY_DEFAULTS.leaseTtlMs, 1000, 24 * 3600_000);
  const everyMs = clampInt(options.everyMs, AUDIT_CHAIN_VERIFY_DEFAULTS.everyMs, 0, 30 * 24 * 3600_000);
  const retryAfterFailureMs = clampInt(
    options.retryAfterFailureMs,
    AUDIT_CHAIN_VERIFY_DEFAULTS.retryAfterFailureMs,
    0,
    30 * 24 * 3600_000,
  );
  const maxFailures = clampInt(options.maxFailures, AUDIT_CHAIN_VERIFY_DEFAULTS.maxFailures, 1, 100);
  const holder = options.holder.slice(0, 160);
  const readPage = options.readPage ?? prismaAdminAuditPageReader(db);
  const leaseUntil = () => new Date(now().getTime() + leaseTtlMs);

  // ---- claim: resume the leased run, or start one -------------------------
  let run: VerificationRow | null = await db.auditChainVerification.findFirst({
    where: { status: "RUNNING", leaseHolder: { not: null } },
  });
  if (run) {
    const expired = !run.leaseExpiresAtUtc || run.leaseExpiresAtUtc.getTime() <= now().getTime();
    if (run.leaseHolder !== holder && !expired) return { ran: false, reason: "held" };
    // Optimistic takeover: only if the lease is still what we read.
    const claimed = await db.auditChainVerification.updateMany({
      where: {
        id: run.id,
        status: "RUNNING",
        leaseHolder: run.leaseHolder,
        leaseExpiresAtUtc: run.leaseExpiresAtUtc,
      },
      data: { leaseHolder: holder, leaseExpiresAtUtc: leaseUntil(), updatedAtUtc: now() },
    });
    if (claimed.count !== 1) return { ran: false, reason: "held" };
    run = await db.auditChainVerification.findUniqueOrThrow({ where: { id: run.id } });
  } else {
    const last = await db.auditChainVerification.findFirst({
      where: { coverage: "FULL", trigger: "scheduled", status: { in: ["VALID", "BROKEN", "FAILED"] } },
      orderBy: { finishedAtUtc: "desc" },
      select: { status: true, finishedAtUtc: true },
    });
    if (last?.finishedAtUtc) {
      const wait = last.status === "FAILED" ? retryAfterFailureMs : everyMs;
      if (now().getTime() - last.finishedAtUtc.getTime() < wait) return { ran: false, reason: "not_due" };
    }
    const head = await readAdminAuditChainHead(db);
    try {
      run = await db.auditChainVerification.create({
        data: {
          coverage: "FULL",
          status: "RUNNING",
          trigger: "scheduled",
          leaseHolder: holder,
          leaseExpiresAtUtc: leaseUntil(),
          boundaryHeadId: head?.id ?? null,
          boundaryHeadCreatedAt: head?.createdAt ?? null,
          boundaryHeadHash: head?.hash ?? null,
          startedAtUtc: now(),
          updatedAtUtc: now(),
        },
      });
    } catch (err) {
      // Another worker created the one leased run between our read and insert.
      if (isUniqueViolation(err)) return { ran: false, reason: "held" };
      throw err;
    }
  }

  const id = run.id;
  const owned = { id, status: "RUNNING", leaseHolder: holder };
  const result = (
    status: AuditChainVerificationStatus,
    state: ChainWalkState,
    extra: Partial<{ paused: boolean; leaseLost: boolean; failure: string | null; finished: VerificationRow | null }> = {},
  ): AuditChainVerificationTickResult => ({
    ran: true,
    verificationId: id,
    status,
    rowsVerified: state.rowsVerified,
    paused: extra.paused ?? false,
    leaseLost: extra.leaseLost ?? false,
    failure: extra.failure ?? null,
    finished: extra.finished ?? null,
  });

  let state = stateOf(run);
  try {
    if (!run.boundaryHeadId || !run.boundaryHeadCreatedAt) {
      // An empty chain is a complete, valid verification of nothing.
      const done = await finish(db, owned, "VALID", state, null, now());
      return result("VALID", state, { finished: done });
    }
    const boundary = { id: run.boundaryHeadId, createdAt: run.boundaryHeadCreatedAt };
    const walk = await walkAdminAuditChain({
      readPage,
      boundary,
      state,
      pageSize,
      maxPages,
      onCheckpoint: async (s) => {
        const saved = await db.auditChainVerification.updateMany({
          where: owned,
          data: { ...checkpointData(s), leaseExpiresAtUtc: leaseUntil(), updatedAtUtc: now() },
        });
        if (saved.count !== 1) return false;
        state = s;
        await options.afterCheckpoint?.(s);
        return true;
      },
    });
    state = walk.state;
    if (walk.outcome === "stopped") return result("RUNNING", state, { leaseLost: true });
    if (walk.outcome === "paused") {
      // Leave it RUNNING with the lease released, so the next tick (on any
      // worker) resumes from the checkpoint.
      const released = await db.auditChainVerification.updateMany({
        where: owned,
        data: { leaseExpiresAtUtc: now(), updatedAtUtc: now() },
      });
      return result("RUNNING", state, { paused: true, leaseLost: released.count !== 1 });
    }
    if (walk.outcome === "complete" && run.boundaryHeadHash && state.cursor?.hash !== run.boundaryHeadHash) {
      // The walk ended on a row that is not the head we snapshotted: the head
      // was removed or rewritten since. That is a break at the boundary.
      const brk: AuditChainBreak = {
        position: state.rowsVerified + 1,
        rowId: run.boundaryHeadId,
        createdAt: run.boundaryHeadCreatedAt,
        reason: "hash_mismatch",
      };
      const done = await finish(db, owned, "BROKEN", state, brk, now());
      return done ? result("BROKEN", state, { finished: done }) : result("RUNNING", state, { leaseLost: true });
    }
    const status = walk.outcome === "broken" ? "BROKEN" : "VALID";
    const done = await finish(db, owned, status, state, walk.outcome === "broken" ? walk.break : null, now());
    return done ? result(status, state, { finished: done }) : result("RUNNING", state, { leaseLost: true });
  } catch (err) {
    // A failed read is a failure of the verifier, not a verdict on the chain.
    // The checkpoint stands; the lease is released so the next tick retries,
    // and after `maxFailures` attempts the run ends FAILED.
    const failure = describeVerifierFailure(err);
    const failures = run.failureCount + 1;
    const terminal = failures >= maxFailures;
    await db.auditChainVerification
      .updateMany({
        where: owned,
        data: {
          failureCount: failures,
          lastFailure: failure,
          leaseExpiresAtUtc: now(),
          updatedAtUtc: now(),
          ...(terminal ? { status: "FAILED", finishedAtUtc: now() } : {}),
        },
      })
      .catch(() => undefined);
    return result(terminal ? "FAILED" : "RUNNING", state, { failure });
  }
}

async function finish(
  db: VerificationDb,
  owned: { id: string; status: string; leaseHolder: string | null },
  status: "VALID" | "BROKEN",
  state: ChainWalkState,
  brk: AuditChainBreak | null,
  at: Date,
): Promise<VerificationRow | null> {
  const saved = await db.auditChainVerification.updateMany({
    where: owned,
    data: {
      ...checkpointData(state),
      status,
      finishedAtUtc: at,
      updatedAtUtc: at,
      breakPosition: brk?.position ?? null,
      breakRowId: brk?.rowId ?? null,
      breakCreatedAt: brk?.createdAt ?? null,
      breakReason: brk?.reason ?? null,
    },
  });
  if (saved.count !== 1) return null;
  return db.auditChainVerification.findUnique({ where: { id: owned.id } });
}

export type RecordedAuditChainVerification =
  | {
      valid: true;
      coverage: AuditChainCoverage;
      partial: boolean;
      verifiedCount: number;
      verificationId: string;
    }
  | {
      valid: false;
      coverage: AuditChainCoverage;
      partial: boolean;
      brokenAt: string;
      breakPosition: number | null;
      verificationId: string;
    };

/**
 * An on-demand verification (the console's "Verify"), recorded. With a
 * `tailLimit` it checks the newest rows only and is recorded PARTIAL; without
 * one it walks the whole chain in pages and is recorded FULL. Either way the
 * boundary is the head at the start, so a concurrent append is not a break.
 * A failure of the verifier itself is recorded FAILED and rethrown.
 */
export async function verifyAdminAuditChainRecorded(
  db: VerificationDb,
  input: { tailLimit: number | null; requestedByUserId?: string | null; pageSize?: number; now?: () => Date },
): Promise<RecordedAuditChainVerification> {
  const now = input.now ?? (() => new Date());
  const startedAt = now();
  const head = await readAdminAuditChainHead(db);
  const requestedByUserId = input.requestedByUserId?.slice(0, 64) ?? null;
  const boundary = {
    boundaryHeadId: head?.id ?? null,
    boundaryHeadCreatedAt: head?.createdAt ?? null,
    boundaryHeadHash: head?.hash ?? null,
  };

  if (input.tailLimit !== null) {
    const tailLimit = Math.max(1, Math.floor(input.tailLimit));
    let rows: AdminAuditVerifyRow[] = [];
    let previousHash: string | null = null;
    if (head) {
      rows = (
        (await db.adminAuditLog.findMany({
          where: atOrBeforeClause(head),
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: tailLimit,
          select: ADMIN_AUDIT_VERIFY_SELECT,
        })) as AdminAuditVerifyRow[]
      ).reverse();
      if (rows[0]) {
        const predecessor = await db.adminAuditLog.findFirst({
          where: beforeClause(rows[0]),
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: { hash: true },
        });
        previousHash = predecessor?.hash ?? null;
      }
    }
    const verdict = verifyAdminAuditRows(rows, previousHash, null);
    let brk: AuditChainBreak | null = null;
    if (!verdict.valid) {
      // The tail does not know its own offset; one indexed count does.
      const before = await db.adminAuditLog.count({
        where: beforeClause({ id: verdict.break.rowId, createdAt: verdict.break.createdAt }),
      });
      brk = { ...verdict.break, position: before + 1 };
    }
    const verifiedCount = brk ? rows.findIndex((r) => r.id === brk!.rowId) : rows.length;
    const last = brk ? (verifiedCount > 0 ? rows[verifiedCount - 1] : null) : rows[rows.length - 1];
    const row = await db.auditChainVerification.create({
      data: {
        coverage: "PARTIAL",
        status: brk ? "BROKEN" : "VALID",
        trigger: "manual",
        requestedByUserId,
        ...boundary,
        firstRowId: rows[0]?.id ?? null,
        firstRowCreatedAt: rows[0]?.createdAt ?? null,
        cursorRowId: last?.id ?? null,
        cursorCreatedAt: last?.createdAt ?? null,
        cursorHash: last?.hash ?? null,
        rowsVerified: Math.max(0, verifiedCount),
        breakPosition: brk?.position ?? null,
        breakRowId: brk?.rowId ?? null,
        breakCreatedAt: brk?.createdAt ?? null,
        breakReason: brk?.reason ?? null,
        startedAtUtc: startedAt,
        finishedAtUtc: now(),
        updatedAtUtc: now(),
      },
    });
    return brk
      ? { valid: false, coverage: "PARTIAL", partial: true, brokenAt: brk.rowId, breakPosition: brk.position, verificationId: row.id }
      : { valid: true, coverage: "PARTIAL", partial: true, verifiedCount: rows.length, verificationId: row.id };
  }

  const run = await db.auditChainVerification.create({
    data: { coverage: "FULL", status: "RUNNING", trigger: "manual", requestedByUserId, ...boundary, startedAtUtc: startedAt, updatedAtUtc: startedAt },
  });
  const owned = { id: run.id, status: "RUNNING", leaseHolder: null };
  let state: ChainWalkState = { cursor: null, first: null, rowsVerified: 0 };
  try {
    let brk: AuditChainBreak | null = null;
    if (head) {
      const walk = await walkAdminAuditChain({
        readPage: prismaAdminAuditPageReader(db),
        boundary: head,
        state,
        pageSize: clampInt(input.pageSize, AUDIT_CHAIN_VERIFY_DEFAULTS.pageSize, 1, 5000),
        maxPages: Number.MAX_SAFE_INTEGER,
      });
      state = walk.state;
      if (walk.outcome === "broken") brk = walk.break;
      else if (state.cursor?.hash !== head.hash) {
        brk = { position: state.rowsVerified + 1, rowId: head.id, createdAt: head.createdAt, reason: "hash_mismatch" };
      }
    }
    await finish(db, owned, brk ? "BROKEN" : "VALID", state, brk, now());
    return brk
      ? { valid: false, coverage: "FULL", partial: false, brokenAt: brk.rowId, breakPosition: brk.position, verificationId: run.id }
      : { valid: true, coverage: "FULL", partial: false, verifiedCount: state.rowsVerified, verificationId: run.id };
  } catch (err) {
    await db.auditChainVerification
      .updateMany({
        where: owned,
        data: { status: "FAILED", failureCount: 1, lastFailure: describeVerifierFailure(err), finishedAtUtc: now(), updatedAtUtc: now() },
      })
      .catch(() => undefined);
    throw err;
  }
}
