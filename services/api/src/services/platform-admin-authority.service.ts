/**
 * OA-24 (owner decision 2D) — GRANTING AND REVOKING PLATFORM ADMINISTRATION.
 *
 * THE GAP. Nothing wrote `User.platformRole`: administrators were made by a
 * direct database edit or by listing an id in `PLATFORM_ADMIN_USER_IDS`, with
 * no audit record either way, and nothing stopped the last one being removed.
 *
 * THE DECISION. Not a web role editor — an OPERATOR COMMAND
 * (`scripts/platform-admin-authority.ts`), which calls this module. It:
 *   - requires an authorized ACTOR (an effective platform administrator who is
 *     not the account being changed away from administration by accident —
 *     see below) and a REASON;
 *   - accounts for BOTH authorities: the database role this command writes and
 *     the deployment allow-list it cannot write (configuration, changed by
 *     redeploy). It reports which apply, and never prints the allow-list;
 *   - refuses to remove the LAST EFFECTIVE administrator;
 *   - plans first: nothing is written unless `apply` is set (a dry run);
 *   - writes the change and its audit record in ONE transaction, serialized
 *     against concurrent runs, so a role never changes unrecorded and two
 *     revocations cannot each believe the other administrator remains.
 *
 * EMERGENCY BOOTSTRAP. With NO effective administrator at all (a new
 * deployment, or a recovery), there is no actor to name. `bootstrap: true`
 * grants the first one with no actor and is refused whenever any effective
 * administrator exists. The other recoverable path is configuration: an id in
 * `PLATFORM_ADMIN_USER_IDS` is an administrator from the next start. Both are
 * documented in docs/admin/platform-administration.md.
 *
 * Authority changes take effect on the next request: the gate reads the role
 * from the database every time (ADM-001), so a revoked administrator's open
 * session is refused immediately.
 */
import type { PrismaClient } from "@prisma/client";

import { prisma as defaultPrisma } from "../db.js";
import { emitPlatformAudit } from "./audit/tenant-audit.service.js";
import {
  envPlatformAdminIds,
  platformAuthoritySources,
  type PlatformAuthoritySource,
} from "./platform-admin.service.js";

const CLOSED_PREFIX = "closed:";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const PLATFORM_ADMIN_CHANGE_MIN_REASON = 10;

export type PlatformAdministrator = {
  userId: string;
  email: string | null;
  sources: PlatformAuthoritySource[];
};

export type PlatformAdministratorInventory = {
  /** Accounts that can act as platform administrators now (existing, not closed). */
  administrators: PlatformAdministrator[];
  /** Allow-list entries naming no usable account (unknown id or closed). A count only. */
  envEntriesWithoutAccount: number;
  /** Database-role holders whose account is closed: they hold the role and cannot use it. */
  closedRoleHolders: number;
};

type UserRow = { id: string; email: string | null; platformRole: string | null; providerUserId: string | null };

const isClosed = (row: Pick<UserRow, "providerUserId">) => row.providerUserId?.startsWith(CLOSED_PREFIX) === true;

/** Everyone who holds platform authority, and where each holds it from. */
export async function listPlatformAdministrators(
  client: Pick<PrismaClient, "user"> = defaultPrisma,
): Promise<PlatformAdministratorInventory> {
  const envIds = envPlatformAdminIds().filter((id) => UUID.test(id));
  const malformedEnv = envPlatformAdminIds().length - envIds.length;
  const rows = (await client.user.findMany({
    where: { OR: [{ platformRole: "admin" }, ...(envIds.length > 0 ? [{ id: { in: envIds } }] : [])] },
    select: { id: true, email: true, platformRole: true, providerUserId: true },
    orderBy: { createdAt: "asc" },
  })) as UserRow[];
  const administrators: PlatformAdministrator[] = [];
  let closedRoleHolders = 0;
  const usableEnv = new Set<string>();
  for (const row of rows) {
    if (isClosed(row)) {
      if (row.platformRole === "admin") closedRoleHolders += 1;
      continue;
    }
    const sources = platformAuthoritySources(row.id, row.platformRole);
    if (sources.length === 0) continue;
    if (sources.includes("environment")) usableEnv.add(row.id);
    administrators.push({ userId: row.id, email: row.email, sources });
  }
  return {
    administrators,
    envEntriesWithoutAccount: envIds.length - usableEnv.size + malformedEnv,
    closedRoleHolders,
  };
}

export type PlatformAdminChangeInput = {
  action: "grant" | "revoke";
  /** The account being changed: its id. */
  targetUserId: string;
  /** The administrator making the change. Null only with `bootstrap`. */
  actorUserId: string | null;
  reason: string;
  /** False (the default at the command line) plans and writes nothing. */
  apply: boolean;
  /** Grant the FIRST administrator when none exists. Refused otherwise. */
  bootstrap?: boolean;
  correlationId?: string | null;
};

export type PlatformAdminChangeCode =
  | "GRANTED"
  | "REVOKED"
  | "WOULD_GRANT"
  | "WOULD_REVOKE"
  | "NO_CHANGE_ALREADY_ADMIN"
  | "NO_CHANGE_NOT_DATABASE_ADMIN"
  | "REASON_REQUIRED"
  | "INVALID_TARGET"
  | "TARGET_NOT_FOUND"
  | "TARGET_ACCOUNT_CLOSED"
  | "TARGET_NOT_A_REGISTERED_ACCOUNT"
  | "ACTOR_REQUIRED"
  | "ACTOR_NOT_AUTHORIZED"
  | "BOOTSTRAP_REFUSED_ADMINISTRATORS_EXIST"
  | "BOOTSTRAP_IS_GRANT_ONLY"
  | "LAST_EFFECTIVE_ADMINISTRATOR";

export type PlatformAdminChangeResult = {
  ok: boolean;
  code: PlatformAdminChangeCode;
  /** True only when a role was written (and its audit record with it). */
  applied: boolean;
  message: string;
  target: { userId: string; email: string | null } | null;
  sourcesBefore: PlatformAuthoritySource[];
  sourcesAfter: PlatformAuthoritySource[];
  /** How many accounts can act as administrators before and after. */
  effectiveAdministrators: { before: number; after: number };
  /** Things the operator must know that the database change does not settle. */
  warnings: string[];
};

function refusal(
  code: PlatformAdminChangeCode,
  message: string,
  partial: Partial<PlatformAdminChangeResult> = {},
): PlatformAdminChangeResult {
  return {
    ok: false,
    code,
    applied: false,
    message,
    target: null,
    sourcesBefore: [],
    sourcesAfter: [],
    effectiveAdministrators: { before: 0, after: 0 },
    warnings: [],
    ...partial,
  };
}

/**
 * Plan — and with `apply`, perform — one grant or revoke. Never throws for a
 * refusal: the result says what was decided and why. Throws only when the
 * database (or the audit write, which rolls the change back) fails.
 */
export async function changePlatformAdmin(
  input: PlatformAdminChangeInput,
  client: PrismaClient = defaultPrisma,
): Promise<PlatformAdminChangeResult> {
  const reason = (input.reason ?? "").trim();
  if (reason.length < PLATFORM_ADMIN_CHANGE_MIN_REASON) {
    return refusal(
      "REASON_REQUIRED",
      `A reason of at least ${PLATFORM_ADMIN_CHANGE_MIN_REASON} characters is required. It is recorded in the platform audit trail.`,
    );
  }
  if (!UUID.test(input.targetUserId ?? "")) {
    return refusal("INVALID_TARGET", "The target must be a user id (UUID).");
  }
  if (input.bootstrap && input.action !== "grant") {
    return refusal("BOOTSTRAP_IS_GRANT_ONLY", "Bootstrap only grants the first administrator.");
  }
  if (!input.bootstrap && !input.actorUserId) {
    return refusal("ACTOR_REQUIRED", "Name the platform administrator making this change (--actor).");
  }

  return client.$transaction(async (txRaw) => {
    const tx = txRaw as unknown as PrismaClient;
    // One authority change at a time, deployment-wide: the last-administrator
    // rule is only true if nobody else is changing the set while it is read.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('platform-admin-authority'))`;

    const inventory = await listPlatformAdministrators(tx);
    const effectiveBefore = inventory.administrators.length;

    const target = (await tx.user.findUnique({
      where: { id: input.targetUserId },
      select: { id: true, email: true, platformRole: true, providerUserId: true },
    })) as UserRow | null;
    if (!target) return refusal("TARGET_NOT_FOUND", "No account has that id.");
    const targetRef = { userId: target.id, email: target.email };
    const sourcesBefore = isClosed(target) ? [] : platformAuthoritySources(target.id, target.platformRole);
    const base = {
      target: targetRef,
      sourcesBefore,
      sourcesAfter: sourcesBefore,
      effectiveAdministrators: { before: effectiveBefore, after: effectiveBefore },
    };

    // ---- Who is acting ----------------------------------------------------
    let actorAuthority: "PLATFORM_ADMIN" | "BOOTSTRAP";
    if (input.bootstrap) {
      if (effectiveBefore > 0) {
        return refusal(
          "BOOTSTRAP_REFUSED_ADMINISTRATORS_EXIST",
          `Bootstrap is for a deployment with no platform administrator. ${effectiveBefore} can act now: name one of them as --actor instead.`,
          base,
        );
      }
      actorAuthority = "BOOTSTRAP";
    } else {
      const actor = inventory.administrators.find((a) => a.userId === input.actorUserId);
      if (!actor) {
        return refusal(
          "ACTOR_NOT_AUTHORIZED",
          "The actor is not an effective platform administrator (database role or deployment allow-list, on an account that is not closed).",
          base,
        );
      }
      actorAuthority = "PLATFORM_ADMIN";
    }

    const warnings: string[] = [];
    if (inventory.envEntriesWithoutAccount > 0) {
      warnings.push(
        `${inventory.envEntriesWithoutAccount} entr${inventory.envEntriesWithoutAccount === 1 ? "y" : "ies"} on the deployment allow-list name no usable account.`,
      );
    }

    // ---- GRANT ------------------------------------------------------------
    if (input.action === "grant") {
      if (isClosed(target)) {
        return refusal("TARGET_ACCOUNT_CLOSED", "That account is closed and cannot be made an administrator.", base);
      }
      if (!target.email) {
        return refusal(
          "TARGET_NOT_A_REGISTERED_ACCOUNT",
          "That identity has no email address (a guest identity). Platform administration needs a registered account.",
          base,
        );
      }
      if (target.platformRole === "admin") {
        return {
          ok: true,
          code: "NO_CHANGE_ALREADY_ADMIN",
          applied: false,
          message: "That account already holds the database role. Nothing was changed.",
          ...base,
          warnings,
        };
      }
      const sourcesAfter: PlatformAuthoritySource[] = ["database", ...sourcesBefore.filter((s) => s !== "database")];
      const effectiveAfter = effectiveBefore + (sourcesBefore.length === 0 ? 1 : 0);
      warnings.push(
        "A platform administrator must sign in with a second factor; the account is guided through enrolling one at its next sign-in if it has none.",
      );
      if (!input.apply) {
        return {
          ok: true,
          code: "WOULD_GRANT",
          applied: false,
          message: "DRY RUN — the database role would be granted. Re-run with --apply to write it.",
          target: targetRef,
          sourcesBefore,
          sourcesAfter,
          effectiveAdministrators: { before: effectiveBefore, after: effectiveAfter },
          warnings,
        };
      }
      await tx.user.update({ where: { id: target.id }, data: { platformRole: "admin" } });
      await emitPlatformAudit(
        {
          action: "admin.platform_admin_granted",
          outcome: "success",
          sourceApp: "SYSTEM",
          actorUserId: input.bootstrap ? null : input.actorUserId,
          // A bootstrap has no account to attribute: it is the operator shell.
          actorType: input.bootstrap ? "SYSTEM" : "HUMAN",
          actorAuthority,
          serviceActor: input.bootstrap ? "operator_command:bootstrap" : "operator_command",
          resourceType: "user",
          resourceId: target.id,
          previousState: sourcesBefore.length > 0 ? "ADMIN" : "NOT_ADMIN",
          requestedState: "ADMIN",
          resultingState: "ADMIN",
          reasonCode: input.bootstrap ? "BOOTSTRAP_FIRST_ADMINISTRATOR" : "OPERATOR_GRANT",
          correlationId: input.correlationId ?? null,
          metadata: {
            reason,
            via: "operator_command",
            sourcesBefore,
            sourcesAfter,
            effectiveAdministratorsBefore: effectiveBefore,
            effectiveAdministratorsAfter: effectiveAfter,
          },
        },
        tx,
      );
      return {
        ok: true,
        code: "GRANTED",
        applied: true,
        message: "The database role was granted and the change was recorded in the platform audit trail.",
        target: targetRef,
        sourcesBefore,
        sourcesAfter,
        effectiveAdministrators: { before: effectiveBefore, after: effectiveAfter },
        warnings,
      };
    }

    // ---- REVOKE -----------------------------------------------------------
    if (target.platformRole !== "admin") {
      if (sourcesBefore.includes("environment")) {
        warnings.push(
          "This account is an administrator through the deployment allow-list only. Remove its id from PLATFORM_ADMIN_USER_IDS and redeploy to end that authority.",
        );
      }
      return {
        ok: sourcesBefore.length === 0,
        code: "NO_CHANGE_NOT_DATABASE_ADMIN",
        applied: false,
        message: sourcesBefore.includes("environment")
          ? "That account holds no database role to revoke; its authority comes from configuration. Nothing was changed."
          : "That account holds no database role. Nothing was changed.",
        ...base,
        warnings,
      };
    }
    const sourcesAfter = sourcesBefore.filter((s) => s !== "database");
    const stillEffective = sourcesAfter.length > 0;
    // A closed account's role is dead weight: clearing it removes nobody.
    const countedBefore = sourcesBefore.length > 0;
    const effectiveAfter = effectiveBefore - (countedBefore && !stillEffective ? 1 : 0);
    if (effectiveAfter < 1) {
      return refusal(
        "LAST_EFFECTIVE_ADMINISTRATOR",
        "Refused: this is the last effective platform administrator. Grant another administrator first; removing the last one would leave the platform with nobody able to administer it or to grant the next.",
        { ...base, sourcesAfter, effectiveAdministrators: { before: effectiveBefore, after: effectiveAfter } },
      );
    }
    if (stillEffective) {
      warnings.push(
        "This account REMAINS an administrator through the deployment allow-list. Remove its id from PLATFORM_ADMIN_USER_IDS and redeploy to end that authority too.",
      );
    }
    if (!input.apply) {
      return {
        ok: true,
        code: "WOULD_REVOKE",
        applied: false,
        message: "DRY RUN — the database role would be revoked. Re-run with --apply to write it.",
        target: targetRef,
        sourcesBefore,
        sourcesAfter,
        effectiveAdministrators: { before: effectiveBefore, after: effectiveAfter },
        warnings,
      };
    }
    await tx.user.update({ where: { id: target.id }, data: { platformRole: null } });
    await emitPlatformAudit(
      {
        action: "admin.platform_admin_revoked",
        outcome: "success",
        sourceApp: "SYSTEM",
        actorUserId: input.actorUserId,
        actorType: "HUMAN",
        actorAuthority,
        serviceActor: "operator_command",
        resourceType: "user",
        resourceId: target.id,
        previousState: "ADMIN",
        requestedState: "NOT_ADMIN",
        resultingState: stillEffective ? "ADMIN" : "NOT_ADMIN",
        reasonCode: "OPERATOR_REVOKE",
        correlationId: input.correlationId ?? null,
        metadata: {
          reason,
          via: "operator_command",
          sourcesBefore,
          sourcesAfter,
          effectiveAdministratorsBefore: effectiveBefore,
          effectiveAdministratorsAfter: effectiveAfter,
        },
      },
      tx,
    );
    return {
      ok: true,
      code: "REVOKED",
      applied: true,
      message: "The database role was revoked and the change was recorded in the platform audit trail.",
      target: targetRef,
      sourcesBefore,
      sourcesAfter,
      effectiveAdministrators: { before: effectiveBefore, after: effectiveAfter },
      warnings,
    };
  });
}
