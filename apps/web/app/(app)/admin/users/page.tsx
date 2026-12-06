"use client";

/**
 * PLATFORM ADMIN — People (ADM-028, ADM-016, ADM-017).
 *
 * WHAT CHANGED
 * ---------------------------------------------------------------------------
 * This roster was a well-built view of the WRONG dimension: identity and
 * security only, with no plan, no subscription, no workspace and no detail
 * route. The console could show a PRO count and could not name a single PRO
 * customer.
 *
 * Three things are new and each closes a specific finding:
 *   • commercial columns and filters — "list our PRO users" is `?tier=PRO`;
 *   • pending cancellation is its own visible state, not an ordinary ACTIVE;
 *   • rows open a real detail page, and `?search=` from global search is
 *     actually READ (it used to be emitted and ignored, so the deep link landed
 *     on an unfiltered page 1 that might not contain the person searched for).
 *
 * The security posture is unchanged: the API's column allow-list still excludes
 * every password hash, MFA secret and token, and `riskStatus` stays honestly
 * null because no per-user risk model exists.
 *
 * OWNER ADMINISTRATION REMEDIATION (OA-05, OA-02, OA-04, OA-29, OA-35)
 * ---------------------------------------------------------------------------
 * "People" listed every row of the users table as a person: 223 for 19
 * registered accounts and 204 historical guest identities, with unverified
 * sign-ups, closed accounts and SSO-managed accounts indistinguishable.
 *   • The DEFAULT list is accounts: registered and not closed. Guest
 *     identities, closed accounts and "all identities" are explicit tabs, each
 *     with its own platform total.
 *   • Every row says what it is (active, not verified, guest identity,
 *     closed), how it signs in, who manages it, where it was created, whether
 *     a second factor is actually enrolled, when it last signed in and when it
 *     was last active — two different facts.
 *   • The page number lives in the URL with the filters, so opening a row and
 *     pressing Back returns to the same page.
 *   • A failed load shows the failure and nothing else: no "No people", no
 *     "Page 1 of 0".
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { platformAuthorityOf, platformAuthoritySourceLabel } from "./[id]/platformAuthority";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";

import {
  PageShell,
  PageHeader,
  FilterBar,
  DataTable,
  useToast,
  type DataTableColumn,
} from "../../../../components/ui";
import { Badge, type BadgeTone } from "../../../../components/ui/Badge";
import { Button } from "../../../../components/ui/Button";
import { Card } from "../../../../components/ui/Card";
import { EmptyState } from "../../../../components/ui/EmptyState";
import { LifecycleRequestQueue } from "./_sections/LifecycleRequestQueue";
import { apiFetch } from "../../../../lib/api";
import { formatUserDate, formatUserDateTime } from "../../../../lib/date";
import { resolveViewerTimeZone } from "@proovra/shared";
import { toSafeUserError } from "../../../../lib/feedback/toSafeUserError";
import { identifierLabel } from "@proovra/shared";
import { billingProviderLabel, planLabel } from "../../../../lib/labels/adminPlatformLabels";
import {
  ADMIN_EMPTY_COPY,
  ADMIN_FAILURE_COPY,
  classifyAdminReadFailure,
  type AdminReadFailure,
} from "../../../../lib/admin/read-state";
import { AdmReadFailure } from "../../../../components/admin/AdminSurfaces";
// PHASE 6 §7 — carry the list state onto the detail URL so the return link
// can put the operator back on the page they filtered, not on page one of
// everything. Only the OWNING collection does this: a link from Billing to
// a customer should return to Billing, not to the customer directory.
import { detailHrefWithReturn } from "../../../../lib/navigation/adminReturnState";
import { useUrlFilterSync } from "../../../../lib/use-url-filter-sync";

type AccountStatus = "ACTIVE" | "UNVERIFIED" | "GUEST" | "CLOSED";
type Population = "registered" | "guest" | "closed" | "all";

type PersonRow = {
  id: string;
  email: string | null;
  name: string | null;
  createdAt: string;
  provider: string;
  /** OA-05 — absent only from an API older than this page. */
  accountStatus?: AccountStatus;
  emailVerifiedAt?: string | null;
  authentication?: {
    methods: string[];
    managed: boolean;
    managedSource: string | null;
    managingOrganizationId: string | null;
    provisionedBy: string | null;
  };
  /** OA-02 — web | native | extension | unknown. */
  registrationChannel?: string;
  platformRole: string | null;
  /** Effective platform authority; resolved on the detail view, null here. */
  platformAuthority?: { effective: boolean; sources: string[] } | null;
  accountTier: string | null;
  subscriptions: Array<{
    id: string;
    provider: string;
    plan: string;
    status: string;
    cancelAtPeriodEnd: boolean;
    currentPeriodEnd: string | null;
  }>;
  pendingCancellation: boolean;
  hasLiveSubscription: boolean;
  personalWorkspaceId: string | null;
  ownedWorkspaceCount: number;
  workspaceMembershipsCount: number;
  orgMembershipsCount: number;
  mfaEnrolled: boolean;
  mfaEnrollmentPending?: boolean;
  /** OA-04 — last successful interactive sign-in. */
  lastSignInAt?: string | null;
  lastLoginAt: string | null;
  /** OA-04 — last qualifying signed-in action. A different fact. */
  lastActivityAt?: string | null;
  memberships: { active: number; suspended: number; revoked: number };
  country: string | null;
  timezone: string | null;
  riskStatus: null;
};

type PopulationTotals = {
  registeredAccounts: number;
  unverifiedAccounts: number;
  guestIdentities: number;
  closedAccounts: number;
  allIdentities: number;
  managedAccounts: number;
  workspaceMemberships: number;
  organizationMemberships: number;
  liveWorkspaces: number;
};

type Response = {
  items: PersonRow[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  population?: Population;
  populations?: PopulationTotals | null;
  /**
   * PRA-D-02 — sent only when a search for an ADDRESS matched no account:
   * whether that address is held by a lead or an invitation instead.
   */
  nonAccountMatches?: { contactSales: boolean; demoRequest: boolean; invitation: boolean } | null;
};

/**
 * PRA-D-02 — an address that is not an account but IS a sales lead, a demo
 * request or an invitation. Says so, and where it is; merges nothing.
 */
function NonAccountAddressHint({ matches }: { matches: NonNullable<Response["nonAccountMatches"]> }) {
  const lines: React.ReactNode[] = [];
  if (matches.contactSales) {
    lines.push(
      <li key="cs">
        This address matches a <strong>sales lead</strong>, not an account.{" "}
        <Link href="/admin/contact-sales">Open Contact sales</Link>
      </li>,
    );
  }
  if (matches.demoRequest) {
    lines.push(
      <li key="demo">
        This address matches a <strong>demo request</strong>, not an account.{" "}
        <Link href="/admin/demo-requests">Open Demo requests</Link>
      </li>,
    );
  }
  if (matches.invitation) {
    lines.push(
      <li key="inv">
        This address matches a <strong>workspace or organization invitation</strong> that has not become an account.
      </li>,
    );
  }
  if (lines.length === 0) return null;
  return (
    <div
      role="note"
      data-testid="admin-people-non-account-hint"
      style={{ marginTop: 12, fontSize: 13, color: "var(--ink-secondary)" }}
    >
      <ul style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 4 }}>{lines}</ul>
      <div style={{ marginTop: 4, color: "var(--ink-muted)" }}>
        Leads and invitations are not accounts and are not listed in People.
      </div>
    </div>
  );
}

const POPULATIONS: ReadonlyArray<{
  value: Population;
  label: string;
  total: (t: PopulationTotals) => number;
  explain: string;
  noun: string;
  pluralNoun: string;
  empty: string;
}> = [
  {
    value: "registered",
    label: "Accounts",
    total: (t) => t.registeredAccounts,
    explain: "Registered accounts that are not closed.",
    noun: "account",
    pluralNoun: "accounts",
    empty: "No account matches the current filters.",
  },
  {
    value: "guest",
    label: "Guest identities",
    total: (t) => t.guestIdentities,
    explain: "Historical guest sign-ins. Kept because evidence is attributed to them; they are not accounts and cannot sign in.",
    noun: "guest identity",
    pluralNoun: "guest identities",
    empty: "No guest identity matches the current filters.",
  },
  {
    value: "closed",
    label: "Closed accounts",
    total: (t) => t.closedAccounts,
    explain: "Accounts their owner closed. Access has ended and personal details are removed; the row is kept for attribution.",
    noun: "closed account",
    pluralNoun: "closed accounts",
    empty: "No closed account matches the current filters.",
  },
  {
    value: "all",
    label: "All identities",
    total: (t) => t.allIdentities,
    explain: "Every identity row: accounts, guest identities and closed accounts together. Not a number of people.",
    noun: "identity",
    pluralNoun: "identities",
    empty: "No identity matches the current filters.",
  },
];

function parsePopulation(raw: string | null): Population {
  return raw === "guest" || raw === "closed" || raw === "all" ? raw : "registered";
}

function parsePage(raw: string | null): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

const STATUS_LABEL: Record<AccountStatus, { label: string; tone: BadgeTone; title: string }> = {
  ACTIVE: { label: "Active", tone: "verified", title: "A registered account that can sign in." },
  UNVERIFIED: {
    label: "Not verified",
    tone: "pending",
    title: "Registered, but the email address was never verified.",
  },
  GUEST: {
    label: "Guest identity",
    tone: "neutral",
    title: "A historical guest sign-in. Not an account.",
  },
  CLOSED: {
    label: "Closed",
    tone: "neutral",
    title: "The owner closed this account. Access has ended.",
  },
};

const METHOD_LABEL: Record<string, string> = {
  PASSWORD: "Password",
  GOOGLE: "Google",
  APPLE: "Apple",
  SSO_OIDC: "SSO (OIDC)",
  SSO_SAML: "SSO (SAML)",
  SSO: "SSO",
};

const CHANNEL_LABEL: Record<string, string> = {
  web: "Web",
  native: "Mobile app",
  extension: "Browser extension",
  unknown: "Unknown",
};

const PAGE_SIZE = 25;

const TIER_TONE: Record<string, BadgeTone> = {
  FREE: "neutral",
  PAYG: "info",
  PRO: "verified",
  TEAM: "governance",
  ENTERPRISE: "governance",
};

function dash(v?: string | null): string {
  const t = typeof v === "string" ? v.trim() : "";
  return t.length > 0 ? t : "—";
}

export default function AdminPeoplePage() {
  const { addToast } = useToast();
  const router = useRouter();
  const params = useSearchParams();

  const [search, setSearch] = useState(params.get("search") ?? "");
  const [applied, setApplied] = useState(params.get("search") ?? "");
  const [tier, setTier] = useState(params.get("tier") ?? "");
  const [provider, setProvider] = useState(params.get("provider") ?? "");
  const [subscriptionStatus, setSubscriptionStatus] = useState(
    params.get("subscriptionStatus") ?? "",
  );
  const [pendingCancellation, setPendingCancellation] = useState(
    params.get("pendingCancellation") === "true",
  );
  const [platformRole, setPlatformRole] = useState(params.get("platformRole") ?? "");
  // OA-05 — the population (tab) and the account-state filters.
  const [population, setPopulation] = useState<Population>(() =>
    parsePopulation(params.get("population")),
  );
  const [verification, setVerification] = useState(params.get("verification") ?? "");
  const [management, setManagement] = useState(params.get("management") ?? "");
  const [mfa, setMfa] = useState(params.get("mfa") ?? "");
  // OA-02 — where the account was created.
  const [registrationChannel, setRegistrationChannel] = useState(
    params.get("registrationChannel") ?? "",
  );

  const [loading, setLoading] = useState(true);
  /**
   * ADM-P2-002 — a failed read used to share its representation, and its render
   * branch, with a successful empty response, whose copy asserts absence.
   */
  const [failure, setFailure] = useState<AdminReadFailure | null>(null);
  const [data, setData] = useState<Response | null>(null);
  // OA-35 — the page is part of the address, like the filters: it is seeded
  // from the URL so Back from a person, a reload and a shared link all land on
  // the page that was open.
  const [page, setPage] = useState(() => parsePage(params.get("page")));
  // The platform totals behind the tabs survive a failed page load: they were
  // true when read, and a tab should not lose its number because one page
  // request failed. They are replaced on every successful load.
  const [populations, setPopulations] = useState<PopulationTotals | null>(null);

  const load = useCallback(
    async (targetPage: number) => {
      setLoading(true);
      try {
        const qs = new URLSearchParams();
        qs.set("page", String(targetPage));
        qs.set("pageSize", String(PAGE_SIZE));
        if (applied.trim()) qs.set("search", applied.trim());
        if (tier) qs.set("tier", tier);
        if (provider) qs.set("provider", provider);
        if (subscriptionStatus) qs.set("subscriptionStatus", subscriptionStatus);
        if (pendingCancellation) qs.set("pendingCancellation", "true");
        if (platformRole) qs.set("platformRole", platformRole);
        qs.set("population", population);
        if (verification) qs.set("verification", verification);
        if (management) qs.set("management", management);
        if (mfa) qs.set("mfa", mfa);
        if (registrationChannel) qs.set("registrationChannel", registrationChannel);

        const res = (await apiFetch(`/v1/admin/users?${qs.toString()}`)) as Response;
        // A deep link (or a list that shrank) can name a page past the end.
        // Walk back to the last real page instead of showing an empty one.
        if (res && res.items.length === 0 && res.total > 0 && res.totalPages > 0 && targetPage > res.totalPages) {
          setPage(res.totalPages);
          const again = new URLSearchParams(qs);
          again.set("page", String(res.totalPages));
          const last = (await apiFetch(`/v1/admin/users?${again.toString()}`)) as Response;
          setData(last ?? null);
          setFailure(null);
          if (last?.populations) setPopulations(last.populations);
          return;
        }
        setData(res ?? null);
        setFailure(null);
        if (res?.populations) setPopulations(res.populations);
        setPage(res?.page ?? targetPage);
      } catch (err) {
        const classified = classifyAdminReadFailure(
          err,
          ADMIN_FAILURE_COPY["/admin/users"],
          toSafeUserError,
        );
        addToast(classified.message, "error");
        setData(null);
        setFailure(classified);
      } finally {
        setLoading(false);
      }
    },
    [
      addToast,
      applied,
      tier,
      provider,
      subscriptionStatus,
      pendingCancellation,
      platformRole,
      population,
      verification,
      management,
      mfa,
      registrationChannel,
    ],
  );

  // The shareable URL follows the FILTERS, not the response — see
  // `lib/use-url-filter-sync.ts` for the click this used to cancel.
  useUrlFilterSync("/admin/users", {
    search: applied.trim(),
    tier,
    provider,
    subscriptionStatus,
    pendingCancellation,
    platformRole,
    // The default population and page one are the bare address.
    population: population === "registered" ? "" : population,
    verification,
    management,
    mfa,
    registrationChannel,
    page: page > 1 ? page : "",
  });

  // OA-35 — the first load opens the page the URL names; a later filter change
  // starts again from page one (the old page number means nothing under a new
  // filter).
  //
  // Keyed on the filter VALUES rather than on "is this the first run": an
  // effect that runs twice for the same filters (development double-invoke)
  // must load the same page twice, not fall through to page one.
  const filterKey = JSON.stringify([
    applied,
    tier,
    provider,
    subscriptionStatus,
    pendingCancellation,
    platformRole,
    population,
    verification,
    management,
    mfa,
    registrationChannel,
  ]);
  const loadedFilterKey = useRef(filterKey);
  useEffect(() => {
    if (loadedFilterKey.current === filterKey) {
      void load(page);
      return;
    }
    loadedFilterKey.current = filterKey;
    setPage(1);
    void load(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    applied,
    tier,
    provider,
    subscriptionStatus,
    pendingCancellation,
    platformRole,
    population,
    verification,
    management,
    mfa,
    registrationChannel,
  ]);

  const goToPage = (target: number) => {
    setPage(target);
    void load(target);
  };

  const columns: DataTableColumn<PersonRow>[] = [
    {
      key: "email",
      header: "Person",
      render: (r) => (
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 620 }}>{dash(r.email)}</div>
          {/* A DATE, NOT A STAMP TO THE SECOND. This read
              `joined 05 Sept 2026, 11:19:54 Europe/Berlin` under every
              address, wrapped to two lines, and made every row in the roster
              three lines tall. LAST LOGIN keeps its full precision, because
              there the seconds are the point. */}
          <div className="adm-help" style={{ marginTop: 2 }}>
            {dash(r.name)} · joined {formatUserDate(r.createdAt)}
          </div>
        </div>
      ),
    },
    {
      key: "accountStatus",
      header: "Status",
      render: (r) => {
        // OA-05 — what this row IS. An older API does not say; the page then
        // says so instead of implying "active".
        const s = r.accountStatus ? STATUS_LABEL[r.accountStatus] : null;
        return s ? (
          <Badge tone={s.tone} title={s.title} dot>
            {s.label}
          </Badge>
        ) : (
          <span style={{ color: "var(--ink-muted)" }} title="This API version does not report account status.">
            Not reported
          </span>
        );
      },
    },
    {
      key: "authentication",
      header: "Sign-in",
      render: (r) => {
        // OA-05 — how the account signs in and who manages it. `provider`
        // alone read "Email" for every SSO- and SCIM-created account.
        const a = r.authentication;
        if (!a) return <span style={{ color: "var(--ink-muted)" }}>Not reported</span>;
        return (
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {a.methods.length === 0 ? (
              <span style={{ color: "var(--ink-muted)" }} title="No sign-in method is active for this row.">
                None
              </span>
            ) : (
              a.methods.map((m) => (
                <Badge key={m} tone="neutral" subtle>
                  {METHOD_LABEL[m] ?? identifierLabel(m)}
                </Badge>
              ))
            )}
            {a.managed ? (
              <Badge
                tone="governance"
                subtle
                title="An organization controls this account's sign-in."
              >
                Managed{a.managedSource ? ` · ${a.managedSource}` : ""}
              </Badge>
            ) : null}
            {a.provisionedBy === "SCIM" ? (
              <Badge tone="info" subtle title="Created by the organization's directory (SCIM).">
                SCIM-provisioned
              </Badge>
            ) : null}
          </div>
        );
      },
    },
    {
      key: "registrationChannel",
      header: "Registered via",
      render: (r) => {
        // OA-02 — client-reported attribution, recorded from 2026-12-06 on.
        const c = r.registrationChannel ?? "unknown";
        return c === "unknown" ? (
          <span
            style={{ color: "var(--ink-muted)" }}
            title="Not recorded: the account was created before the channel was recorded, or by an app version that does not report it."
          >
            Unknown
          </span>
        ) : (
          <span>{CHANNEL_LABEL[c] ?? identifierLabel(c)}</span>
        );
      },
    },
    {
      key: "tier",
      header: "Account tier",
      render: (r) =>
        r.accountTier ? (
          <Badge tone={TIER_TONE[r.accountTier] ?? "neutral"}>{r.accountTier}</Badge>
        ) : (
          <span style={{ color: "var(--ink-muted)" }}>None</span>
        ),
    },
    {
      key: "subscription",
      header: "Subscription",
      render: (r) => {
        if (r.subscriptions.length === 0) {
          return <span style={{ color: "var(--ink-muted)" }}>—</span>;
        }
        const live = r.subscriptions.filter(
          (s) => s.status === "ACTIVE" || s.status === "TRIALING",
        );
        const shown = live.length > 0 ? live : r.subscriptions.slice(0, 1);
        return (
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {shown.map((s) => (
              <Badge
                key={s.id}
                tone={s.status === "ACTIVE" ? "verified" : "neutral"}
                subtle
              >
                {billingProviderLabel(s.provider)} {planLabel(s.plan)} ·{" "}
                {identifierLabel(s.status)}
              </Badge>
            ))}
            {r.pendingCancellation ? (
              <Badge tone="pending" title="Active, but will not renew">
                Cancels at period end
              </Badge>
            ) : null}
          </div>
        );
      },
    },
    {
      key: "workspaces",
      header: "Workspaces",
      align: "right",
      render: (r) => (
        <span title={`${r.ownedWorkspaceCount} owned · ${r.orgMembershipsCount} org memberships`}>
          {r.workspaceMembershipsCount}
        </span>
      ),
    },
    {
      key: "memberships",
      header: "Membership states",
      render: (r) => (
        // ADM-028 — these are MEMBERSHIP states. They were previously rendered
        // as "Account suspended" / "Deactivated", which the data never
        // supported: `User` models no account-level disable at all.
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", fontSize: 12 }}>
          <Badge tone="verified" subtle>
            {r.memberships.active} active
          </Badge>
          {r.memberships.suspended > 0 ? (
            <Badge tone="pending" subtle>
              {r.memberships.suspended} suspended
            </Badge>
          ) : null}
          {r.memberships.revoked > 0 ? (
            <Badge tone="risk" subtle>
              {r.memberships.revoked} revoked
            </Badge>
          ) : null}
        </div>
      ),
    },
    {
      key: "platformRole",
      header: "Platform role",
      render: (r) => {
        // OA-24 — EFFECTIVE authority and where it comes from. The database
        // role alone missed an administrator granted by deployment
        // configuration; an API older than the field is read through the role.
        const authority = platformAuthorityOf({
          platformRole: r.platformRole,
          platformAuthority: r.platformAuthority as never,
        });
        return authority.effective ? (
          <span data-people-platform-authority={authority.sources.join("+")}>
            <Badge tone="governance">Admin</Badge>{" "}
            <span style={{ fontSize: 11.5, color: "var(--ink-secondary)" }}>
              {platformAuthoritySourceLabel(authority.sources)}
            </span>
          </span>
        ) : (
          <span style={{ color: "var(--ink-muted)" }}>—</span>
        );
      },
    },
    {
      key: "mfa",
      header: "MFA",
      render: (r) =>
        // OA-05 — "Enrolled" only when a factor is ACTIVE. An enrolment that
        // was started and never completed protects nothing.
        r.mfaEnrolled ? (
          <Badge tone="verified" subtle>
            Enrolled
          </Badge>
        ) : r.mfaEnrollmentPending ? (
          <Badge tone="pending" subtle title="Enrolment was started and never completed. No second factor is active.">
            Not finished
          </Badge>
        ) : (
          <Badge tone="neutral" subtle>
            None
          </Badge>
        ),
    },
    {
      key: "lastLoginAt",
      header: "Last sign-in",
      nowrap: true,
      // OA-04 — every successful interactive sign-in counts: password, the
      // verification link, Google/Apple, SSO. Never a background refresh.
      render: (r) => {
        const at = r.lastSignInAt ?? r.lastLoginAt;
        return at ? formatUserDateTime(at) : "—";
      },
    },
    {
      key: "lastActivityAt",
      header: "Last activity",
      nowrap: true,
      // OA-04 — the last signed-in action. Not the same thing as a sign-in.
      render: (r) => (r.lastActivityAt ? formatUserDateTime(r.lastActivityAt) : "—"),
    },
  ];

  const clear = () => {
    setSearch("");
    setApplied("");
    setTier("");
    setProvider("");
    setSubscriptionStatus("");
    setPendingCancellation(false);
    setPlatformRole("");
    setVerification("");
    setManagement("");
    setMfa("");
    setRegistrationChannel("");
  };

  const total = data?.total ?? 0;
  const totalPages = data?.totalPages ?? 0;
  const rangeStart = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const rangeEnd = Math.min(page * PAGE_SIZE, total);
  const activePopulation = POPULATIONS.find((p) => p.value === population) ?? POPULATIONS[0]!;
  // OA-29 — the footer states a count and a page position. Both are facts
  // about a response, so there is no footer without one: not while the read
  // has failed, and not before the first one has answered.
  const showFooter = !failure && data !== null;
  const viewerZone = resolveViewerTimeZone();

  return (
    <PageShell
      width="full"
      header={
        <PageHeader
          eyebrow="Platform control center"
          title="People"
          subtitle="Registered accounts, with how each one signs in, where it was created and what it pays for. Guest identities and closed accounts are separate lists with their own totals. Membership states are shown as memberships — this platform models no account-level disable, so nothing here claims one."
        />
      }
      >

      {/* OA-05 — the populations, each with its own platform total. */}
      {/* A group of toggle buttons, not ARIA tabs: they filter one list, they
          do not switch between panels. */}
      <div
        role="group"
        aria-label="Population"
        data-testid="people-populations"
        style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}
      >
        {POPULATIONS.map((p) => {
          const selected = p.value === population;
          return (
            <button
              key={p.value}
              type="button"
              aria-pressed={selected}
              data-population={p.value}
              title={p.explain}
              onClick={() => setPopulation(p.value)}
              style={{
                minHeight: 44,
                padding: "8px 14px",
                borderRadius: 10,
                border: selected ? "1px solid var(--accent-500)" : "1px solid var(--border-default)",
                background: selected ? "var(--surface-card)" : "transparent",
                fontWeight: selected ? 650 : 500,
                // The console's one selected-tab ink (as `.adm-tab[aria-selected]`).
                color: selected ? "var(--accent-600)" : "var(--ink-secondary)",
                cursor: "pointer",
              }}
            >
              {p.label}
              <span style={{ marginLeft: 8, color: "var(--ink-secondary)" }} data-population-total={p.value}>
                {populations ? p.total(populations).toLocaleString("en-US") : "…"}
              </span>
            </button>
          );
        })}
      </div>
      <p className="adm-help" style={{ marginTop: 0, marginBottom: 12 }} data-testid="people-population-explain">
        {activePopulation.explain}
        {populations ? (
          <>
            {" "}
            {populations.unverifiedAccounts.toLocaleString("en-US")} of the accounts are not verified and{" "}
            {populations.managedAccounts.toLocaleString("en-US")} are managed by an organization. Separately — and not to be
            added to accounts — there are {populations.workspaceMemberships.toLocaleString("en-US")} workspace memberships,{" "}
            {populations.organizationMemberships.toLocaleString("en-US")} organization memberships and{" "}
            {populations.liveWorkspaces.toLocaleString("en-US")} live workspaces: one account can hold several memberships.
          </>
        ) : null}
      </p>

      <FilterBar
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={() => void load(page)}>
              Refresh
            </Button>
            <Button variant="ghost" size="sm" onClick={clear}>
              Clear
            </Button>
          </>
        }
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setApplied(search);
          }}
          style={{ display: "contents" }}
        >
          <FilterBar.Search
            label="Search people by email or name"
            value={search}
            onChange={setSearch}
            onBlur={() => setApplied(search)}
            placeholder="Email or name…"
          />
        </form>

        <FilterBar.Select
          label="Account tier"
          value={tier}
          onChange={setTier}
          options={[
            { value: "", label: "All tiers" },
            { value: "FREE", label: "Free" },
            { value: "PAYG", label: "Pay-as-you-go" },
            { value: "PRO", label: "Pro" },
            { value: "TEAM", label: "Team plan" },
            { value: "ENTERPRISE", label: "Enterprise" },
          ]}
        />

        <FilterBar.Select
          label="Subscription status"
          value={subscriptionStatus}
          onChange={setSubscriptionStatus}
          options={[
            { value: "", label: "Any subscription" },
            { value: "ACTIVE", label: "Active" },
            { value: "TRIALING", label: "Trialing" },
            { value: "PAST_DUE", label: "Past due" },
            { value: "CANCELED", label: "Canceled" },
          ]}
        />

        <FilterBar.Select
          label="Cancellation"
          value={pendingCancellation ? "true" : ""}
          onChange={(v) => setPendingCancellation(v === "true")}
          options={[
            { value: "", label: "Any cancellation state" },
            { value: "true", label: "Pending cancellation" },
          ]}
        />

        <FilterBar.Select
          label="Created with"
          value={provider}
          onChange={setProvider}
          options={[
            { value: "", label: "Any provider" },
            { value: "EMAIL", label: "Email (incl. SSO-created)" },
            { value: "GOOGLE", label: "Google" },
            { value: "APPLE", label: "Apple" },
            { value: "GUEST", label: "Guest" },
          ]}
        />

        <FilterBar.Select
          label="Verification"
          value={verification}
          onChange={setVerification}
          options={[
            { value: "", label: "Verified or not" },
            { value: "unverified", label: "Not verified" },
            { value: "verified", label: "Verified" },
          ]}
        />

        <FilterBar.Select
          label="Management"
          value={management}
          onChange={setManagement}
          options={[
            { value: "", label: "Managed or not" },
            { value: "managed", label: "Managed by an organization" },
            { value: "self", label: "Self-managed" },
          ]}
        />

        <FilterBar.Select
          label="MFA"
          value={mfa}
          onChange={setMfa}
          options={[
            { value: "", label: "Any MFA state" },
            { value: "enrolled", label: "Enrolled" },
            { value: "none", label: "Not enrolled" },
          ]}
        />

        <FilterBar.Select
          label="Registered via"
          value={registrationChannel}
          onChange={setRegistrationChannel}
          options={[
            { value: "", label: "Any channel" },
            { value: "web", label: "Web" },
            { value: "native", label: "Mobile app" },
            { value: "extension", label: "Browser extension" },
            { value: "unknown", label: "Unknown (not recorded)" },
          ]}
        />

        <FilterBar.Select
          label="Platform role"
          value={platformRole}
          onChange={setPlatformRole}
          options={[
            { value: "", label: "All roles" },
            { value: "admin", label: "Platform admin" },
          ]}
        />
      </FilterBar>

      <Card>
        <DataTable<PersonRow>
          ariaLabel="Platform people"
          columns={columns}
          rows={data?.items ?? []}
          getRowId={(r) => r.id}
          loading={loading}
          rowActionLabel={(r) => `Open ${r.email ?? r.name ?? "person"}`}
          onRowClick={(r) => router.push(
            detailHrefWithReturn(
              `/admin/users/${encodeURIComponent(r.id)}`,
              params?.toString() ?? null,
            ),
          )}
          emptyState={
            failure ? (
              <AdmReadFailure failure={failure} onRetry={() => void load(page)} />
            ) : (
              <EmptyState variant="inline"
                title={ADMIN_EMPTY_COPY["/admin/users"].title}
                purpose={`${activePopulation.empty} Adjust the search or filters above, or open another population.`}
              />
            )
          }
        />
        {!failure && data && data.total === 0 && data.nonAccountMatches ? (
          <NonAccountAddressHint matches={data.nonAccountMatches} />
        ) : null}

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            flexWrap: "wrap",
            fontSize: 13,
            color: "var(--ink-secondary)",
            marginTop: 16,
          }}
        >
          {showFooter ? (
            <>
              <span data-testid="people-result-count">
                {total === 0
                  ? `No ${activePopulation.pluralNoun} match`
                  : `Showing ${rangeStart}–${rangeEnd} of ${total.toLocaleString("en-US")} ${total === 1 ? activePopulation.noun : activePopulation.pluralNoun}`}
              </span>
              {totalPages > 0 ? (
                <div style={{ display: "flex", alignItems: "center", gap: 8 }} data-testid="people-pager">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => goToPage(page - 1)}
                    disabled={loading || page <= 1}
                    disabledReason={page <= 1 ? "This is the first page." : undefined}
                  >
                    Previous
                  </Button>
                  <span style={{ minWidth: 90, textAlign: "center" }}>
                    Page {page} of {totalPages}
                  </span>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => goToPage(page + 1)}
                    disabled={loading || page >= totalPages}
                    disabledReason={page >= totalPages ? "This is the last page." : undefined}
                  >
                    Next
                  </Button>
                </div>
              ) : null}
            </>
          ) : null}
        </div>
        <p className="adm-help" style={{ marginTop: 10, marginBottom: 0 }} data-testid="people-timezone-note">
          Every date and time on this page is shown in {viewerZone}. Sorted by registration date, newest first.
        </p>
      </Card>

      <LifecycleRequestQueue />
    </PageShell>
  );
}
