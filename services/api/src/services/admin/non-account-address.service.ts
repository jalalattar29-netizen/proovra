/**
 * PRA-D-02 — "THIS ADDRESS IS A SALES LEAD, NOT AN ACCOUNT."
 *
 * The owner searched People for addresses that were never accounts: they had
 * written in through Contact sales or asked for a demo. People correctly found
 * nothing, and said nothing more, so the address looked lost.
 *
 * When a People search for an ADDRESS matches no account, this answers — as
 * booleans only — whether that exact address (case-insensitive) is held by a
 * contact-sales request, a demo request or a pending invitation. It returns no
 * row, no name, no count beyond "yes/no", and never links, merges or
 * reclassifies anything: a lead stays a lead. Platform-admin only (the People
 * route is the only caller).
 */
import type { PrismaClient } from "@prisma/client";

import { prisma as defaultPrisma } from "../../db.js";

export type NonAccountAddressMatches = {
  contactSales: boolean;
  demoRequest: boolean;
  invitation: boolean;
};

/** An address-shaped search term; anything else is not looked up. */
export function addressShapedTerm(search: string | null | undefined): string | null {
  const t = (search ?? "").trim();
  if (t.length < 3 || t.length > 320) return null;
  return /^[^\s@]+@[^\s@]+$/.test(t) ? t : null;
}

export async function findNonAccountAddressMatches(
  address: string,
  client: PrismaClient = defaultPrisma,
): Promise<NonAccountAddressMatches> {
  const eq = { equals: address, mode: "insensitive" as const };
  const [contactSales, demoRequest, teamInvite, orgInvite] = await Promise.all([
    client.contactSalesRequest.findFirst({ where: { workEmail: eq }, select: { id: true } }),
    client.demoRequest.findFirst({ where: { workEmail: eq }, select: { id: true } }),
    client.teamInvite.findFirst({ where: { email: eq }, select: { id: true } }),
    client.organizationInvite.findFirst({ where: { email: eq }, select: { id: true } }),
  ]);
  return {
    contactSales: contactSales !== null,
    demoRequest: demoRequest !== null,
    invitation: teamInvite !== null || orgInvite !== null,
  };
}
