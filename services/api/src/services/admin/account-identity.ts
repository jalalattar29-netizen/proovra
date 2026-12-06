/**
 * PRA-A-08 / PRA-A-10 — WHOSE ROW IS THIS, IN ONE BATCHED READ.
 *
 * Several platform-admin feeds carry a bare `userId` (Recent platform activity,
 * the Global timeline's sign-ins and security events). An operator cannot act
 * on a UUID. This resolves every id on a page with ONE `users` query (never one
 * per row) into what the console may show about it:
 *
 *   ACCOUNT  a registered account: its address and a link to its detail page;
 *   GUEST    a historical guest identity: not an account, no address;
 *   CLOSED   a closed account: kept for attribution, no address shown;
 *   MISSING  the id no longer resolves to a row.
 *
 * Only `email` is read beyond the population markers: no name, no provider
 * subject, nothing else leaves this function.
 */
import type { PrismaClient } from "@prisma/client";

import { prisma as defaultPrisma } from "../../db.js";
import { isClosedSubject } from "./people-population.js";

export type AccountIdentityKind = "ACCOUNT" | "GUEST" | "CLOSED" | "MISSING";

export type AccountIdentity = {
  kind: AccountIdentityKind;
  /** Shown only for a live registered account. */
  email: string | null;
  /** `/admin/users/:id` for an account (also a closed one); null otherwise. */
  href: string | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function resolveAccountIdentities(
  userIds: ReadonlyArray<string | null | undefined>,
  client: PrismaClient = defaultPrisma,
): Promise<Map<string, AccountIdentity>> {
  const ids = [...new Set(userIds.filter((v): v is string => typeof v === "string" && UUID.test(v)))];
  const out = new Map<string, AccountIdentity>();
  if (ids.length === 0) return out;
  const rows = await client.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, email: true, provider: true, providerUserId: true },
  });
  for (const r of rows) {
    const href = `/admin/users/${encodeURIComponent(r.id)}`;
    if (isClosedSubject(r.providerUserId)) {
      out.set(r.id, { kind: "CLOSED", email: null, href });
    } else if (r.provider === "GUEST") {
      out.set(r.id, { kind: "GUEST", email: null, href: null });
    } else {
      out.set(r.id, { kind: "ACCOUNT", email: r.email ?? null, href });
    }
  }
  for (const id of ids) if (!out.has(id)) out.set(id, { kind: "MISSING", email: null, href: null });
  return out;
}
