// Configuration is loaded explicitly, by name (PHASE 12 — POINT 7).
import "../src/env.js";

/**
 * OA-24 — THE OPERATOR COMMAND FOR PLATFORM ADMINISTRATION.
 *
 * Grants or revokes the platform-administrator DATABASE role, and lists who
 * holds platform authority and from where. It is run by an operator with shell
 * access to the API host and the database credentials it already uses; there is
 * deliberately no web control that edits this role.
 *
 *   List (read-only):
 *     pnpm --filter proovra-api tsx scripts/platform-admin-authority.ts list
 *
 *   Plan a grant (DRY RUN — the default, writes nothing):
 *     pnpm --filter proovra-api tsx scripts/platform-admin-authority.ts grant \
 *       --target <user-id> --actor <admin-user-id> --reason "why, at least 10 characters"
 *
 *   Apply it:
 *     ... grant --target <user-id> --actor <admin-user-id> --reason "..." --apply
 *
 *   Revoke:
 *     ... revoke --target <user-id> --actor <admin-user-id> --reason "..." [--apply]
 *
 *   Emergency bootstrap — ONLY when no effective administrator exists:
 *     ... grant --target <user-id> --bootstrap --reason "..." [--apply]
 *
 * RULES (enforced in src/services/platform-admin-authority.service.ts)
 *   - an authorized actor (an effective administrator) and a reason are required;
 *   - the last effective administrator is never removed;
 *   - the deployment allow-list (PLATFORM_ADMIN_USER_IDS) is ACCOUNTED FOR and
 *     never printed: the output says which source each administrator has and
 *     how many allow-list entries name no usable account;
 *   - a change and its audit record commit together or not at all.
 *
 * Exit status: 0 when the plan or the change succeeded (including "nothing to
 * change"), 2 when it was refused, 1 on an unexpected failure.
 */
import { prisma } from "../src/db.js";
import {
  changePlatformAdmin,
  listPlatformAdministrators,
} from "../src/services/platform-admin-authority.service.js";

type Args = { command: string | null; flags: Map<string, string | true> };

function parseArgs(argv: string[]): Args {
  const flags = new Map<string, string | true>();
  let command: string | null = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags.set(key, next);
        i += 1;
      } else {
        flags.set(key, true);
      }
    } else if (command === null) {
      command = arg;
    }
  }
  return { command, flags };
}

const text = (v: string | true | undefined): string => (typeof v === "string" ? v : "");
const out = (line: string) => process.stdout.write(`${line}\n`);

async function main(): Promise<number> {
  const { command, flags } = parseArgs(process.argv.slice(2));

  if (command === "list") {
    const inventory = await listPlatformAdministrators(prisma);
    out(`Effective platform administrators: ${inventory.administrators.length}`);
    for (const a of inventory.administrators) {
      out(`  ${a.userId}  ${a.email ?? "(no email)"}  source: ${a.sources.join(" + ")}`);
    }
    if (inventory.envEntriesWithoutAccount > 0) {
      out(`Allow-list entries naming no usable account: ${inventory.envEntriesWithoutAccount}`);
    }
    if (inventory.closedRoleHolders > 0) {
      out(`Closed accounts still holding the database role (cannot act): ${inventory.closedRoleHolders}`);
    }
    return 0;
  }

  if (command !== "grant" && command !== "revoke") {
    out("Usage: platform-admin-authority.ts <list|grant|revoke> --target <user-id> --actor <admin-user-id> --reason \"...\" [--apply] [--bootstrap]");
    return 2;
  }

  const apply = flags.get("apply") === true;
  const result = await changePlatformAdmin(
    {
      action: command,
      targetUserId: text(flags.get("target")),
      actorUserId: text(flags.get("actor")) || null,
      reason: text(flags.get("reason")),
      apply,
      bootstrap: flags.get("bootstrap") === true,
      correlationId: `operator-command-${Date.now()}`,
    },
    prisma,
  );

  out(`${result.ok ? (result.applied ? "APPLIED" : apply ? "NO CHANGE" : "PLAN") : "REFUSED"} — ${result.code}`);
  out(result.message);
  if (result.target) {
    out(`Target: ${result.target.userId}  ${result.target.email ?? "(no email)"}`);
    out(`Authority before: ${result.sourcesBefore.join(" + ") || "none"}`);
    out(`Authority after:  ${result.sourcesAfter.join(" + ") || "none"}`);
    out(
      `Effective administrators: ${result.effectiveAdministrators.before} → ${result.effectiveAdministrators.after}`,
    );
  }
  for (const warning of result.warnings) out(`Note: ${warning}`);
  return result.ok ? 0 : 2;
}

main()
  .then(async (code) => {
    await prisma.$disconnect();
    process.exit(code);
  })
  .catch(async (err) => {
    // The message only: a connection error can carry a URL with credentials.
    process.stderr.write(`platform-admin-authority failed: ${err instanceof Error ? err.name : "error"}\n`);
    await prisma.$disconnect().catch(() => undefined);
    process.exit(1);
  });
