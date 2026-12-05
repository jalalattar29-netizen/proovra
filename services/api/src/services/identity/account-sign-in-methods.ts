import type { PrismaClient } from "@prisma/client";

/**
 * WHICH ACCOUNTS CAN SIGN IN WITH A PASSWORD — as a set of ids.
 *
 * The People roster shows how each account signs in (OA-05). Whether a
 * password exists is a fact about the account; the hash itself is not for any
 * list or admin surface. This asks the database "which of these ids have one"
 * and returns only the ids: the stored value is never selected, so it never
 * enters this process's memory on this path.
 */
export async function accountIdsWithPassword(
  client: PrismaClient,
  userIds: ReadonlyArray<string>,
): Promise<Set<string>> {
  if (userIds.length === 0) return new Set();
  const rows = await client.user.findMany({
    where: { id: { in: [...userIds] }, passwordHash: { not: null } },
    select: { id: true },
  });
  return new Set(rows.map((r) => r.id));
}
