import type { Prisma, PrismaClient } from "@prisma/client";

import { prisma as defaultPrisma } from "../../db.js";
import { liveWorkspaceWhere } from "@proovra/shared-runtime";

/**
 * THE PEOPLE POPULATIONS — one definition for Overview, People and Traffic
 * (OA-05, OA-03, OA-43).
 *
 * `users` holds four different things, and the console used to count them as
 * one ("223 people" for 19 registered accounts and 204 guest identities):
 *
 *   REGISTERED  an account a person signs in to: any provider except GUEST,
 *               and not closed. THE DEFAULT everywhere a figure says
 *               "accounts", "people" or "users". An unverified sign-up is a
 *               registered account with the status UNVERIFIED.
 *   GUEST       a historical guest identity (provider GUEST, not closed). Guest
 *               sign-in was removed; these rows are kept because evidence is
 *               attributed to them. They are identities, never accounts.
 *   CLOSED      an account its owner closed: access ended, the provider subject
 *               scrambled to `closed:<id>` (account-closed.ts), personal data
 *               removed once no legal hold defers it. Kept for attribution;
 *               never counted as an account.
 *   ALL         every row — "identities", labelled as that and nothing else.
 *
 * Nothing here deletes, merges or rewrites a row. These are read predicates.
 */
export const PEOPLE_POPULATIONS = ["registered", "guest", "closed", "all"] as const;
export type PeoplePopulation = (typeof PEOPLE_POPULATIONS)[number];

/** The durable marker account closure writes (identity/account-closed.ts). */
const CLOSED_SUBJECT_PREFIX = "closed:";

/** Synthetic provider subjects of accounts an Organization's IdP created. */
const MANAGED_SUBJECT_PREFIXES = ["sso-", "saml-", "scim-"] as const;

export function closedAccountWhere(): Prisma.UserWhereInput {
  return { providerUserId: { startsWith: CLOSED_SUBJECT_PREFIX } };
}

export function notClosedAccountWhere(): Prisma.UserWhereInput {
  return { NOT: { providerUserId: { startsWith: CLOSED_SUBJECT_PREFIX } } };
}

/** Non-closed registered accounts — the default population. */
export function registeredAccountWhere(): Prisma.UserWhereInput {
  return {
    provider: { not: "GUEST" },
    NOT: { providerUserId: { startsWith: CLOSED_SUBJECT_PREFIX } },
  };
}

/** Non-closed guest identities. */
export function guestIdentityWhere(): Prisma.UserWhereInput {
  return {
    provider: "GUEST",
    NOT: { providerUserId: { startsWith: CLOSED_SUBJECT_PREFIX } },
  };
}

export function populationWhere(population: PeoplePopulation): Prisma.UserWhereInput {
  switch (population) {
    case "registered":
      return registeredAccountWhere();
    case "guest":
      return guestIdentityWhere();
    case "closed":
      return closedAccountWhere();
    case "all":
      return {};
  }
}

/**
 * An account whose sign-in an Organization controls: marked managed by the
 * identity-mode authority, or created by an Organization's IdP (its synthetic
 * subject says which protocol).
 */
export function managedAccountWhere(): Prisma.UserWhereInput {
  return {
    OR: [
      { identityMode: "MANAGED_ENTERPRISE" },
      ...MANAGED_SUBJECT_PREFIXES.map((p) => ({ providerUserId: { startsWith: p } })),
    ],
  };
}

/**
 * A registered account that has not proven its address: not closed, not a
 * guest, not managed by an Organization (whose IdP vouches for the address),
 * and with no verification stamp.
 */
export function unverifiedAccountWhere(): Prisma.UserWhereInput {
  return {
    AND: [registeredAccountWhere(), { emailVerifiedAt: null }, { NOT: managedAccountWhere() }],
  };
}

export function isClosedSubject(providerUserId: string | null | undefined): boolean {
  return typeof providerUserId === "string" && providerUserId.startsWith(CLOSED_SUBJECT_PREFIX);
}

/** Which IdP protocol created this account, from its synthetic subject. */
export function provisionedBy(providerUserId: string | null | undefined): "OIDC" | "SAML" | "SCIM" | null {
  if (typeof providerUserId !== "string") return null;
  if (providerUserId.startsWith("sso-")) return "OIDC";
  if (providerUserId.startsWith("saml-")) return "SAML";
  if (providerUserId.startsWith("scim-")) return "SCIM";
  return null;
}

/** SQL twin of `registeredAccountWhere()` for raw queries over `users` (alias `u`). */
export const REGISTERED_ACCOUNT_SQL = `u."provider" <> 'GUEST' AND u."provider_user_id" NOT LIKE 'closed:%'`;

export type PeoplePopulationTotals = {
  /** Non-closed registered accounts — "accounts". */
  registeredAccounts: number;
  /** Of those, the ones that have not verified their address. */
  unverifiedAccounts: number;
  /** Non-closed guest identities (historical). */
  guestIdentities: number;
  /** Closed accounts (any former kind). */
  closedAccounts: number;
  /** Every row in `users`: accounts + guest identities + closed. */
  allIdentities: number;
  /** Registered accounts an Organization manages (SSO / SCIM). */
  managedAccounts: number;
  /**
   * Different things from accounts, counted separately so nobody adds them:
   * one account can hold many memberships, and a workspace is not a person.
   */
  workspaceMemberships: number;
  organizationMemberships: number;
  liveWorkspaces: number;
};

/**
 * The platform-wide totals behind the People tabs. Independent of any search
 * or filter: a tab's count is the size of that population, not of the page.
 */
export async function readPeoplePopulationTotals(
  client: PrismaClient = defaultPrisma,
): Promise<PeoplePopulationTotals> {
  const [
    registeredAccounts,
    unverifiedAccounts,
    guestIdentities,
    closedAccounts,
    allIdentities,
    managedAccounts,
    workspaceMemberships,
    organizationMemberships,
    liveWorkspaces,
  ] = await Promise.all([
    client.user.count({ where: registeredAccountWhere() }),
    client.user.count({ where: unverifiedAccountWhere() }),
    client.user.count({ where: guestIdentityWhere() }),
    client.user.count({ where: closedAccountWhere() }),
    client.user.count(),
    client.user.count({ where: { AND: [registeredAccountWhere(), managedAccountWhere()] } }),
    client.teamMember.count(),
    client.organizationMembership.count(),
    client.team.count({ where: liveWorkspaceWhere() }),
  ]);
  return {
    registeredAccounts,
    unverifiedAccounts,
    guestIdentities,
    closedAccounts,
    allIdentities,
    managedAccounts,
    workspaceMemberships,
    organizationMemberships,
    liveWorkspaces,
  };
}
