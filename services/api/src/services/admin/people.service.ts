import type { Prisma, PrismaClient } from "@prisma/client";

import { prisma as defaultPrisma } from "../../db.js";
import { envPlatformAdminIds, platformAuthoritySources } from "../platform-admin.service.js";
import { liveWorkspaceWhere } from "@proovra/shared-runtime";
import { resolveCommercialContext } from "../billing/commercial-context.service.js";
import { accountIdsWithPassword } from "../identity/account-sign-in-methods.js";
import {
  interactiveSignInSessionWhere,
  legacySignInEventWhere,
  readSessionInventoryStart,
} from "../identity/sign-in-activity.js";
import { readLastActivityByAccount } from "./account-activity.service.js";
import {
  isRegistrationChannel,
  type RegistrationChannel,
} from "../identity/registration-channel.js";
import {
  isClosedSubject,
  managedAccountWhere,
  populationWhere,
  provisionedBy,
  readPeoplePopulationTotals,
  unverifiedAccountWhere,
  type PeoplePopulation,
  type PeoplePopulationTotals,
} from "./people-population.js";

/**
 * PLATFORM ADMIN — PEOPLE / CUSTOMER DIRECTORY (ADM-028, ADM-006, ADM-016).
 *
 * WHAT WAS WRONG
 * ---------------------------------------------------------------------------
 * `/v1/admin/users` was a well-built roster of the WRONG DIMENSION. Its column
 * allow-list is exemplary — no password hash, no MFA secret, a `lastLoginAt`
 * derived from a real analytics event that returns null rather than guessing —
 * but it carried no commercial dimension whatsoever: no plan, no entitlement,
 * no subscription, no provider, no renewal, no personal workspace, no billing
 * ownership, and no per-user detail route.
 *
 * So the console could show a PRO count (in fact two conflicting ones, from two
 * different populations on two different pages) and could not name a single PRO
 * customer. "List our PRO subscribers" required a database query.
 *
 * WHERE COMMERCIAL TRUTH COMES FROM
 * ---------------------------------------------------------------------------
 * `resolveCommercialContext({ type: "PERSONAL_ACCOUNT" })` — the same authority
 * checkout and the billing UI read, including the single 7-day grace rule. It
 * is called on the DETAIL view, where one subject is being examined.
 *
 * The ROSTER cannot call it per row without rebuilding the N+1 that ADM-014
 * exists to remove, so it reports the ENTITLEMENT TIER — the stored account
 * projection, batched — and labels it as exactly that. The distinction is real
 * and is preserved rather than papered over: a user in the grace window is PRO
 * canonically and PAST_DUE at the provider, and an operator filtering the
 * roster is filtering on the tier, not on the composed verdict.
 */

/**
 * OA-05 — what a row IS, in one word the roster can show.
 *
 *   ACTIVE      a registered account that can sign in
 *   UNVERIFIED  a registered account whose address was never verified
 *   GUEST       a historical guest identity (not an account)
 *   CLOSED      an account its owner closed (kept for attribution)
 */
export type AdminAccountStatus = "ACTIVE" | "UNVERIFIED" | "GUEST" | "CLOSED";

/**
 * How the account signs in and who manages it. `provider` on the row is the
 * provider the account was CREATED with and reads "EMAIL" for every account
 * an Organization's IdP created — which is how SSO and SCIM accounts used to
 * be listed as "Email".
 */
export type AdminAuthentication = {
  /**
   * The methods that can sign this account in today: PASSWORD, GOOGLE, APPLE,
   * SSO_OIDC, SSO_SAML, SSO. Empty for a guest identity and a closed account.
   */
  methods: string[];
  /** True when an Organization controls this account's sign-in. */
  managed: boolean;
  /** How that management was established: SAML | OIDC | SCIM | DOMAIN. */
  managedSource: string | null;
  managingOrganizationId: string | null;
  /** The IdP protocol that CREATED the account (OIDC | SAML | SCIM), if one did. */
  provisionedBy: "OIDC" | "SAML" | "SCIM" | null;
};

export type AdminPersonRow = {
  id: string;
  email: string | null;
  name: string | null;
  createdAt: string;
  provider: string;
  /** OA-05 — see AdminAccountStatus. */
  accountStatus: AdminAccountStatus;
  emailVerifiedAt: string | null;
  /** OA-05 — see AdminAuthentication. */
  authentication: AdminAuthentication;
  /**
   * OA-02 — where the account was created: web | native | extension |
   * unknown. Client-reported attribution; "unknown" for every account created
   * before it was recorded and for clients that do not report it.
   */
  registrationChannel: RegistrationChannel;
  platformRole: string | null;
  /**
   * EFFECTIVE platform-administrator authority and where it comes from
   * (database role, environment/bootstrap list). Resolved for every roster
   * row and on the detail view (OA-24); `platformRole` above is the stored
   * database role only and is not the whole answer. null only from an API
   * older than the field.
   */
  platformAuthority: { effective: boolean; sources: string[] } | null;
  /** Active `Entitlement.plan` — the ACCOUNT tier projection, not a verdict. */
  accountTier: string | null;
  /**
   * EVERY provider subscription on the account, newest first.
   *
   * Deliberately a list rather than one "primary" row. A first draft of this
   * returned a single subscription chosen by a preference rule, and an executed
   * test caught what that costs: a user holding both a winding-down PRO
   * subscription and a live TEAM one showed whichever the rule happened to
   * favour, so `?pendingCancellation=true` could return a row whose visible
   * subscription said `cancelAtPeriodEnd: false`. A filter that contradicts the
   * row it returned is worse than no filter.
   */
  subscriptions: Array<{
    id: string;
    provider: string;
    plan: string;
    status: string;
    /** ADM-016 — an ACTIVE subscription that is winding down. */
    cancelAtPeriodEnd: boolean;
    currentPeriodEnd: string | null;
  }>;
  /**
   * Derived across ALL of the account's subscriptions, so it agrees with the
   * `pendingCancellation` filter by construction rather than by coincidence.
   */
  pendingCancellation: boolean;
  hasLiveSubscription: boolean;
  personalWorkspaceId: string | null;
  ownedWorkspaceCount: number;
  workspaceMembershipsCount: number;
  orgMembershipsCount: number;
  /**
   * OA-05 — true only when a second factor is ACTIVE, i.e. its enrolment was
   * completed. An enrolment that was started and never finished protects
   * nothing and is reported separately.
   */
  mfaEnrolled: boolean;
  /** An enrolment was started and not completed (and no factor is active). */
  mfaEnrollmentPending: boolean;
  /**
   * OA-04 — the latest successful INTERACTIVE sign-in (see
   * identity/sign-in-activity.ts). `lastLoginAt` is the same value under the
   * name older readers use.
   */
  lastSignInAt: string | null;
  lastLoginAt: string | null;
  /**
   * OA-04 — the latest qualifying signed-in ACTION. A different fact from the
   * last sign-in: someone who signed in a month ago and worked today has an
   * old sign-in and a recent activity.
   */
  lastActivityAt: string | null;
  /**
   * ADM-028 — WORKSPACE-MEMBERSHIP states, named for what they are.
   *
   * These were previously rendered as "Account suspended" / "Deactivated".
   * They are neither: they are derived from `TeamMember.status` across ALL of a
   * user's memberships, so someone suspended from one workspace and active in
   * five read as suspended platform-wide. `User` models no account-level
   * disable at all, so there is no honest account status to show — and
   * inventing a label for one is how an operator ends up believing an account
   * was disabled when nothing of the kind happened.
   */
  memberships: { active: number; suspended: number; revoked: number };
  country: string | null;
  timezone: string | null;
  /** No per-user risk model exists. Honestly null; never a fabricated score. */
  riskStatus: null;
};

export type AdminPeopleFilters = {
  page: number;
  pageSize: number;
  search?: string;
  /**
   * Restrict to an explicit id set. Used by the DETAIL view so it reuses this
   * one projection instead of building a second — two code paths computing
   * "what tier is this person on" is the defect class this whole remediation is
   * removing, and it would be absurd to reintroduce it here.
   */
  ids?: string[];
  /**
   * OA-05 — which population to list. Defaults to `registered` (non-closed
   * registered accounts); an explicit `ids` lookup defaults to `all` so a
   * detail view can open a guest identity or a closed account.
   */
  population?: PeoplePopulation;
  /** Registered accounts by verification state. */
  verification?: "verified" | "unverified";
  /** Accounts an Organization manages (SSO / SCIM), or the rest. */
  management?: "managed" | "self";
  /** Second factor: completed enrolment, or none active. */
  mfa?: "enrolled" | "none";
  registrationChannel?: RegistrationChannel;
  platformRole?: "admin";
  provider?: string;
  /** Filter on the active entitlement tier — this is how "list PRO users" works. */
  tier?: string;
  subscriptionStatus?: string;
  /** ADM-016 — surface the customers who are leaving. */
  pendingCancellation?: boolean;
  organizationId?: string;
  teamId?: string;
};

export type AdminPeopleResult = {
  items: AdminPersonRow[];
  page: number;
  pageSize: number;
  /** Rows matching the population AND every filter — what the pager counts. */
  total: number;
  totalPages: number;
  /** The population this page was read from. */
  population: PeoplePopulation;
  /**
   * OA-05 — platform totals per population, independent of the filters, so
   * each tab shows the size of its population. Absent on an `ids` lookup.
   */
  populations: PeoplePopulationTotals | null;
  /** The zone every timestamp in this payload is expressed in. */
  timeZone: "UTC";
};

export class PersonNotFoundError extends Error {
  constructor() {
    super("USER_NOT_FOUND");
    this.name = "PersonNotFoundError";
  }
}

/** The population a filter set resolves to (see `AdminPeopleFilters.population`). */
export function resolvePopulation(f: AdminPeopleFilters): PeoplePopulation {
  return f.population ?? (f.ids ? "all" : "registered");
}

function buildPeopleWhere(f: AdminPeopleFilters): Prisma.UserWhereInput {
  const and: Prisma.UserWhereInput[] = [];

  const population = resolvePopulation(f);
  if (population !== "all") and.push(populationWhere(population));
  if (f.verification === "unverified") and.push(unverifiedAccountWhere());
  if (f.verification === "verified") and.push({ NOT: unverifiedAccountWhere() });
  if (f.management === "managed") and.push(managedAccountWhere());
  if (f.management === "self") and.push({ NOT: managedAccountWhere() });
  if (f.mfa === "enrolled") and.push({ mfaFactors: { some: { status: "ACTIVE" } } });
  if (f.mfa === "none") and.push({ mfaFactors: { none: { status: "ACTIVE" } } });
  if (f.registrationChannel) and.push({ registrationChannel: f.registrationChannel });

  if (f.ids) and.push({ id: { in: f.ids } });
  // OA-24 — "Platform admin" means EFFECTIVE authority: the database role or
  // the deployment allow-list. Filtering on the column alone left an
  // administrator granted by configuration out of the list of administrators.
  if (f.platformRole) {
    const envIds = envPlatformAdminIds().filter((id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id));
    and.push(
      envIds.length > 0
        ? { OR: [{ platformRole: f.platformRole }, { id: { in: envIds } }] }
        : { platformRole: f.platformRole },
    );
  }
  if (f.provider) and.push({ provider: f.provider as never });

  if (f.search?.trim()) {
    const q = f.search.trim();
    and.push({
      OR: [
        { email: { contains: q, mode: "insensitive" } },
        { displayName: { contains: q, mode: "insensitive" } },
        { firstName: { contains: q, mode: "insensitive" } },
        { lastName: { contains: q, mode: "insensitive" } },
      ],
    });
  }

  // Commercial filters — all pushed into the database (ADM-014's lesson).
  if (f.tier) {
    and.push({ entitlements: { some: { active: true, plan: f.tier as never } } });
  }
  if (f.subscriptionStatus) {
    and.push({
      subscriptions: { some: { status: f.subscriptionStatus as never } },
    });
  }
  if (f.pendingCancellation === true) {
    and.push({
      subscriptions: { some: { status: "ACTIVE", cancelAtPeriodEnd: true } },
    });
  }
  if (f.organizationId) {
    and.push({
      organizationMemberships: { some: { organizationId: f.organizationId } },
    });
  }
  if (f.teamId) {
    and.push({ teamMembers: { some: { teamId: f.teamId } } });
  }

  return and.length === 0 ? {} : and.length === 1 ? and[0]! : { AND: and };
}

export async function listAdminPeople(
  filters: AdminPeopleFilters,
  client: PrismaClient = defaultPrisma,
): Promise<AdminPeopleResult> {
  const page = Math.max(1, filters.page);
  const pageSize = Math.min(100, Math.max(1, filters.pageSize));
  const where = buildPeopleWhere(filters);
  const population = resolvePopulation(filters);

  const [total, users, populations] = await Promise.all([
    client.user.count({ where }),
    client.user.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      // Explicit allow-list. NO passwordHash. NO MFA secret material.
      select: {
        id: true,
        email: true,
        displayName: true,
        firstName: true,
        lastName: true,
        createdAt: true,
        provider: true,
        // The closure marker and the IdP-provisioning prefix live here; the
        // value itself is never sent (see `isClosedSubject` / `provisionedBy`).
        providerUserId: true,
        emailVerifiedAt: true,
        identityMode: true,
        managingOrganizationId: true,
        managedIdentitySource: true,
        registrationChannel: true,
        platformRole: true,
        country: true,
        timezone: true,
        _count: {
          select: {
            organizationMemberships: true,
            teamMembers: true,
            // OA-05 — ACTIVE only: an enrolment that was never completed is
            // not a second factor.
            mfaFactors: { where: { status: "ACTIVE" } },
          },
        },
        teamMembers: { select: { status: true } },
      },
    }),
    // The tab totals are platform totals; a single-person lookup has no tabs.
    filters.ids ? Promise.resolve(null) : readPeoplePopulationTotals(client),
  ]);

  const ids = users.map((u) => u.id);
  if (ids.length === 0) {
    return {
      items: [],
      page,
      pageSize,
      total,
      // A page past the end of a non-empty list still reports the real page
      // count, so the pager can walk back instead of reading "Page 3 of 0".
      totalPages: total === 0 ? 0 : Math.ceil(total / pageSize),
      population,
      populations,
      timeZone: "UTC",
    };
  }

  // PRA-A-19 — the boundary between the two sign-in sources, the same one the
  // period figures use (account-activity.service.ts).
  const inventoryStart = await readSessionInventoryStart(client);

  // Batched rollups for the page. Never one query per row.
  const [
    entitlements,
    subscriptions,
    personalSpaces,
    ownedCounts,
    lastLogins,
    lastSessions,
    lastActivities,
    pendingFactors,
    identityLinks,
    idpMappings,
    passwordHolders,
  ] = await Promise.all([
      client.entitlement.findMany({
        where: { userId: { in: ids }, active: true },
        select: { userId: true, plan: true, updatedAt: true },
        orderBy: { updatedAt: "desc" },
      }),
      client.subscription.findMany({
        where: { userId: { in: ids } },
        select: {
          id: true,
          userId: true,
          provider: true,
          plan: true,
          status: true,
          cancelAtPeriodEnd: true,
          currentPeriodEnd: true,
          createdAt: true,
        },
        orderBy: { createdAt: "desc" },
      }),
      client.team.findMany({
        where: {
          ownerUserId: { in: ids },
          workspaceKind: "PERSONAL",
          ...liveWorkspaceWhere(),
        },
        select: { id: true, ownerUserId: true },
      }),
      client.team.groupBy({
        by: ["ownerUserId"],
        where: {
          ownerUserId: { in: ids },
          workspaceKind: { in: ["OWNED", "ORGANIZATION"] },
          ...liveWorkspaceWhere(),
        },
        _count: { _all: true },
      }),
      client.analyticsEvent.groupBy({
        by: ["userId"],
        // PRA-A-19 — a legacy sign-in event counts only before the session
        // inventory began; after it the session row is the one authority.
        where: { AND: [legacySignInEventWhere(inventoryStart), { userId: { in: ids } }] },
        _max: { createdAt: true },
      }),
      // OA-04 — the session inventory is the record of a sign-in: every
      // interactive sign-in (password, verification link, Google/Apple, OIDC,
      // SAML, with or without a second factor) writes a row, and a refresh
      // does not exist. The analytics event above is the record only for
      // sign-ins older than the inventory.
      client.authenticatedSession.groupBy({
        by: ["userId"],
        where: { userId: { in: ids }, ...interactiveSignInSessionWhere() },
        _max: { issuedAtUtc: true },
      }),
      // OA-04 — last ACTIVITY: the newest qualifying action, from the SAME
      // reader the active count uses (activity events, evidence the account
      // captured, reports the person requested). Batched for the page.
      readLastActivityByAccount(client, ids),
      client.mfaFactor.groupBy({
        by: ["userId"],
        where: { userId: { in: ids }, status: "ENROLLING" },
        _count: { _all: true },
      }),
      client.userIdentityLink.findMany({
        where: { userId: { in: ids }, status: "ACTIVE" },
        select: { userId: true, provider: true },
      }),
      client.externalIdentityMapping.findMany({
        where: { userId: { in: ids }, unlinkedAtUtc: null },
        select: { userId: true, provider: true },
      }),
      accountIdsWithPassword(client, ids),
    ]);

  const tierByUser = new Map<string, string>();
  for (const e of entitlements) {
    if (!tierByUser.has(e.userId)) tierByUser.set(e.userId, String(e.plan));
  }
  // ALL subscriptions per user. No "primary" is chosen, because there is no
  // rule that picks one correctly for every question an operator might be
  // asking — see the type comment on `subscriptions`.
  const subsByUser = new Map<string, Array<(typeof subscriptions)[number]>>();
  for (const s of subscriptions) {
    const list = subsByUser.get(s.userId) ?? [];
    list.push(s);
    subsByUser.set(s.userId, list);
  }
  const personalByUser = new Map(
    personalSpaces.map((t) => [t.ownerUserId, t.id] as const),
  );
  const ownedByUser = new Map(
    ownedCounts.map((c) => [c.ownerUserId, c._count._all] as const),
  );
  // OA-04 / PRA-A-19 — the later of the two sign-in sources, per account (the
  // legacy one already bounded to before the inventory).
  const lastLoginByUser = new Map<string, Date>();
  const noteSignIn = (userId: string | null, at: Date | null) => {
    if (!userId || !at) return;
    const held = lastLoginByUser.get(userId);
    if (!held || held.getTime() < at.getTime()) lastLoginByUser.set(userId, at);
  };
  for (const l of lastLogins) noteSignIn(l.userId, l._max.createdAt);
  for (const s of lastSessions) noteSignIn(s.userId, s._max.issuedAtUtc);
  const lastActivityByUser = lastActivities;
  const pendingFactorUsers = new Set(pendingFactors.map((p) => p.userId));
  const linkedProvidersByUser = new Map<string, Set<string>>();
  for (const link of identityLinks) {
    const set = linkedProvidersByUser.get(link.userId) ?? new Set<string>();
    set.add(String(link.provider));
    linkedProvidersByUser.set(link.userId, set);
  }
  const idpProtocolsByUser = new Map<string, Set<string>>();
  for (const m of idpMappings) {
    const set = idpProtocolsByUser.get(m.userId) ?? new Set<string>();
    // GENERIC_SCIM is provisioning, not a way to sign in. A vendor-named
    // mapping (Okta, Entra ID, Google Workspace) does not say which protocol
    // it uses, so it is reported as SSO without one.
    if (m.provider === "GENERIC_SAML") set.add("SSO_SAML");
    else if (m.provider === "GENERIC_OIDC") set.add("SSO_OIDC");
    else if (m.provider !== "GENERIC_SCIM") set.add("SSO");
    idpProtocolsByUser.set(m.userId, set);
  }

  return {
    items: users.map((u) => {
      const composed =
        [u.firstName, u.lastName].filter(Boolean).join(" ").trim() || null;
      const subs = subsByUser.get(u.id) ?? [];
      const statuses = u.teamMembers.map((m) => String(m.status));
      const closed = isClosedSubject(u.providerUserId);
      const guest = String(u.provider) === "GUEST";
      const createdByIdp = provisionedBy(u.providerUserId);
      const managed = u.identityMode === "MANAGED_ENTERPRISE" || createdByIdp !== null;
      const accountStatus: AdminAccountStatus = closed
        ? "CLOSED"
        : guest
          ? "GUEST"
          : !u.emailVerifiedAt && !managed
            ? "UNVERIFIED"
            : "ACTIVE";
      // The ways this account can sign in today. A closed account and a guest
      // identity have none: closure ends every method, and guest sign-in was
      // removed.
      const methods = new Set<string>();
      if (!closed && !guest) {
        if (passwordHolders.has(u.id)) methods.add("PASSWORD");
        if (String(u.provider) === "GOOGLE" || String(u.provider) === "APPLE") {
          methods.add(String(u.provider));
        }
        for (const p of linkedProvidersByUser.get(u.id) ?? []) {
          if (p === "GOOGLE" || p === "APPLE") methods.add(p);
        }
        for (const p of idpProtocolsByUser.get(u.id) ?? []) methods.add(p);
        if (createdByIdp === "OIDC") methods.add("SSO_OIDC");
        if (createdByIdp === "SAML") methods.add("SSO_SAML");
      }
      const lastSignIn = lastLoginByUser.get(u.id)?.toISOString() ?? null;
      return {
        id: u.id,
        email: u.email ?? null,
        name: u.displayName ?? composed,
        createdAt: u.createdAt.toISOString(),
        provider: String(u.provider),
        accountStatus,
        emailVerifiedAt: u.emailVerifiedAt?.toISOString() ?? null,
        authentication: {
          methods: [...methods].sort(),
          managed,
          managedSource: u.managedIdentitySource
            ? String(u.managedIdentitySource)
            : createdByIdp,
          managingOrganizationId: u.managingOrganizationId ?? null,
          provisionedBy: createdByIdp,
        },
        registrationChannel: isRegistrationChannel(u.registrationChannel)
          ? u.registrationChannel
          : "unknown",
        platformRole: u.platformRole ?? null,
        // OA-24 — effective authority and its source(s), resolved for every
        // row from the role already selected and the in-memory allow-list:
        // no query per row. A closed account holds a role it cannot use.
        platformAuthority: (() => {
          const sources = platformAuthoritySources(u.id, u.platformRole ?? null);
          return { effective: sources.length > 0 && !closed, sources };
        })(),
        accountTier: tierByUser.get(u.id) ?? null,
        subscriptions: subs.map((s) => ({
          id: s.id,
          provider: String(s.provider),
          plan: String(s.plan),
          status: String(s.status),
          cancelAtPeriodEnd: s.cancelAtPeriodEnd,
          currentPeriodEnd: s.currentPeriodEnd?.toISOString() ?? null,
        })),
        pendingCancellation: subs.some(
          (s) => s.status === "ACTIVE" && s.cancelAtPeriodEnd,
        ),
        hasLiveSubscription: subs.some(
          (s) => s.status === "ACTIVE" || s.status === "TRIALING",
        ),
        personalWorkspaceId: personalByUser.get(u.id) ?? null,
        ownedWorkspaceCount: ownedByUser.get(u.id) ?? 0,
        workspaceMembershipsCount: u._count.teamMembers,
        orgMembershipsCount: u._count.organizationMemberships,
        mfaEnrolled: u._count.mfaFactors > 0,
        mfaEnrollmentPending: u._count.mfaFactors === 0 && pendingFactorUsers.has(u.id),
        lastSignInAt: lastSignIn,
        lastLoginAt: lastLoginByUser.get(u.id)?.toISOString() ?? null,
        lastActivityAt: lastActivityByUser.get(u.id)?.toISOString() ?? null,
        memberships: {
          active: statuses.filter((s) => s === "ACTIVE").length,
          suspended: statuses.filter((s) => s === "SUSPENDED").length,
          revoked: statuses.filter((s) => s === "REVOKED").length,
        },
        country: u.country ?? null,
        timezone: u.timezone ?? null,
        riskStatus: null,
      };
    }),
    page,
    pageSize,
    total,
    totalPages: total === 0 ? 0 : Math.ceil(total / pageSize),
    population,
    populations,
    timeZone: "UTC",
  };
}

export type AdminPersonDetail = AdminPersonRow & {
  /**
   * The CANONICAL account commercial verdict from `resolveCommercialContext`.
   * Distinct from `accountTier` above, which is the stored entitlement row: in
   * the grace window the two legitimately disagree, and an operator deciding
   * whether someone still has access needs the composed answer.
   */
  commercial: {
    plan: string;
    lifecycleState: string;
    paidActive: boolean;
    mutationsAllowed: boolean;
    graceEndsAtUtc: string | null;
    billingOwnerUserId: string | null;
  } | null;
  commercialUnavailableReason: string | null;
  /**
   * The row cap each list below was read under.
   *
   * Sent because the console cannot disclose a cap it cannot see: every list
   * on the person detail page was rendered as though it were complete, so
   * someone with four hundred workspace memberships appeared to have two
   * hundred and a payment history that stops at twenty-five looked like the
   * whole history.
   */
  caps: {
    workspaces: number;
    organizations: number;
    payments: number;
    closure: number;
    dataExport: number;
  };
  /**
   * The evidence-credit WALLET, read through the canonical reader.
   *
   * An operator deciding whether to grant credits has to see what is already
   * there — and `granted` is reported separately from `purchased` because
   * they are different facts: one the customer paid for, one the platform gave
   * them. A single "credits" figure would let a support decision look like a
   * purchase in the very surface used to make the next one.
   */
  wallet: {
    availableCredits: number;
    purchasedCredits: number;
    grantedCredits: number;
    consumedCredits: number;
  } | null;
  workspaces: Array<{
    id: string;
    name: string;
    kind: string;
    lifecycle: "LIVE" | "CLOSED";
    role: string | null;
    memberStatus: string | null;
    isOwner: boolean;
  }>;
  organizations: Array<{
    id: string;
    name: string;
    kind: string;
    role: string;
    status: string;
  }>;
  payments: Array<{
    id: string;
    provider: string;
    amountCents: number;
    currency: string;
    status: string;
    createdAt: string;
  }>;
  lifecycleRequests: {
    closure: Array<{ id: string; status: string; requestedAtUtc: string }>;
    dataExport: Array<{ id: string; status: string; requestedAtUtc: string }>;
  };
  evidenceCount: number;
};

export async function getAdminPersonDetail(
  userId: string,
  client: PrismaClient = defaultPrisma,
): Promise<AdminPersonDetail> {
  // Reuse the roster projection for this ONE id, so the detail view and the
  // roster can never report a different tier or subscription for the same
  // person.
  const base =
    (await listAdminPeople({ page: 1, pageSize: 1, ids: [userId] }, client))
      .items[0] ?? null;
  if (!base) throw new PersonNotFoundError();

  let commercial: AdminPersonDetail["commercial"] = null;
  let wallet: AdminPersonDetail["wallet"] = null;
  let commercialUnavailableReason: string | null = null;
  try {
    const ctx = await resolveCommercialContext({
      type: "PERSONAL_ACCOUNT",
      userId,
    });
    commercial = {
      plan: String(ctx.plan),
      lifecycleState: ctx.lifecycle.state,
      paidActive: ctx.lifecycle.paidActive,
      mutationsAllowed: ctx.lifecycle.mutationsAllowed,
      graceEndsAtUtc: ctx.lifecycle.graceEndsAtUtc?.toISOString() ?? null,
      billingOwnerUserId: ctx.billingOwnerUserId ?? null,
    };
  } catch {
    commercialUnavailableReason =
      "The canonical commercial context could not be resolved for this account. The stored entitlement tier is shown unchanged; it is not a substitute.";
  }

  try {
    const { readEvidenceCreditWallet } = await import(
      "../billing/evidence-credits.service.js"
    );
    const w = await readEvidenceCreditWallet(userId);
    wallet = {
      availableCredits: w.availableCredits,
      purchasedCredits: w.purchasedCredits,
      grantedCredits: w.grantedCredits,
      consumedCredits: w.consumedCredits,
    };
  } catch {
    // A wallet that cannot be read is reported as absent, never as zero: an
    // operator must not be shown a balance the platform did not confirm.
    wallet = null;
  }

  /**
   * THE ROW CAPS, NAMED AND SENT.
   *
   * Every list below is read under a `take`, and the person detail page
   * rendered all five with no indication of it: someone with four hundred
   * workspace memberships appeared to have two hundred, and a payment history
   * that stops at twenty-five looked like the whole history. A cap the client
   * cannot see is a cap the client cannot disclose.
   */
  const CAPS = {
    workspaces: 200,
    organizations: 100,
    payments: 25,
    closure: 10,
    dataExport: 10,
  } as const;

  const [memberships, orgMemberships, payments, closures, exports, evidenceCount] =
    await Promise.all([
      client.teamMember.findMany({
        where: { userId },
        select: {
          role: true,
          status: true,
          team: {
            select: {
              id: true,
              name: true,
              workspaceKind: true,
              closedAtUtc: true,
              ownerUserId: true,
            },
          },
        },
        take: CAPS.workspaces,
      }),
      client.organizationMembership.findMany({
        where: { userId },
        select: {
          role: true,
          status: true,
          organization: { select: { id: true, name: true, kind: true } },
        },
        take: CAPS.organizations,
      }),
      client.payment.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        take: CAPS.payments,
        // providerPaymentId DELIBERATELY omitted — it is a provider handle.
        select: {
          id: true,
          provider: true,
          amountCents: true,
          currency: true,
          status: true,
          createdAt: true,
        },
      }),
      // ADM-031 — these models exist and were invisible to Platform Admin.
      client.accountClosureRequest.findMany({
        where: { userId },
        orderBy: { requestedAtUtc: "desc" },
        take: CAPS.closure,
        select: { id: true, status: true, requestedAtUtc: true },
      }),
      client.accountDataExportRequest.findMany({
        where: { userId },
        orderBy: { requestedAtUtc: "desc" },
        take: CAPS.dataExport,
        select: { id: true, status: true, requestedAtUtc: true },
      }),
      client.evidence.count({ where: { ownerUserId: userId, deletedAt: null } }),
    ]);

  return {
    ...base,
    commercial,
    commercialUnavailableReason,
    wallet,
    /** The row caps every list below was read under. See CAPS above. */
    caps: CAPS,
    workspaces: memberships
      .filter((m) => m.team)
      .map((m) => ({
        id: m.team!.id,
        name: m.team!.name,
        kind: String(m.team!.workspaceKind),
        lifecycle: m.team!.closedAtUtc ? ("CLOSED" as const) : ("LIVE" as const),
        role: m.role ? String(m.role) : null,
        memberStatus: m.status ? String(m.status) : null,
        isOwner: m.team!.ownerUserId === userId,
      })),
    organizations: orgMemberships
      .filter((m) => m.organization)
      .map((m) => ({
        id: m.organization!.id,
        name: m.organization!.name,
        kind: String(m.organization!.kind),
        role: String(m.role),
        status: String(m.status),
      })),
    payments: payments.map((p) => ({
      id: p.id,
      provider: String(p.provider),
      amountCents: p.amountCents,
      currency: p.currency,
      status: String(p.status),
      createdAt: p.createdAt.toISOString(),
    })),
    lifecycleRequests: {
      closure: closures.map((c) => ({
        id: c.id,
        status: c.status,
        requestedAtUtc: c.requestedAtUtc.toISOString(),
      })),
      dataExport: exports.map((e) => ({
        id: e.id,
        status: e.status,
        requestedAtUtc: e.requestedAtUtc.toISOString(),
      })),
    },
    evidenceCount,
  };
}

