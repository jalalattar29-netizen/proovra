"use client";
import { identifierLabel } from "@proovra/shared";
import { toSafeUserError } from "../../../../lib/feedback/toSafeUserError";
import {
  ADMIN_FAILURE_COPY,
  classifyAdminReadFailure,
  type AdminReadFailure,
} from "../../../../lib/admin/read-state";
import { AdmReadFailure } from "../../../../components/admin/AdminSurfaces";

import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { useUrlFilterSync } from "../../../../lib/use-url-filter-sync";
import { PageShell, PageHeader, PageSection, DataTable } from "../../../../components/ui";
import { Card } from "../../../../components/ui/Card";
import { Badge } from "../../../../components/ui/Badge";
import {
  AdmInline,
  AdmKpi,
  AdmSkeleton,
} from "../../../../components/admin/AdminSurfaces";
import { EmptyState } from "../../../../components/ui/EmptyState";
import { apiFetch } from "../../../../lib/api";
import { ResultCount } from "../../../../components/ui/ResultCount";
import { useToast } from "../../../../components/ui";
import { formatUserDateTime } from "../../../../lib/date";

/**
 * OA-03 / OA-43 — the windowed activity figures, their definition and how far
 * back the records behind them go. Absent from an API older than this page.
 */
type AccountActivity = {
  window: { startUtc: string; endUtc: string };
  activeRegisteredAccounts: number;
  signedInAccounts: number;
  actedAccounts: number;
  bySource?: { signIns: number; activityEvents: number; evidenceCaptured: number; reportsRequested: number };
  newRegistrations: number;
  newRegistrationsByChannel: Record<string, number>;
  definition: string;
  exclusions: string[];
  coverage: {
    signInRecordsStartAtUtc: string | null;
    activityEventsStartAtUtc: string | null;
    registrationChannelStartAtUtc: string | null;
    windowFullyCovered: boolean;
    /** Every record source behind the figure, with its first record. */
    sources?: Array<{ source: string; label: string; startAtUtc: string | null }>;
    limitations?: string[];
  };
};

type AdminSummary = {
  /** OA-05 — accounts: registered and not closed. */
  totalUsers: number;
  registeredUsers: number;
  unverifiedUsers?: number;
  guestUsers: number;
  closedUsers?: number;
  /** OA-03 — active registered accounts IN THE SELECTED WINDOW. */
  activeUsers: number;
  activity?: AccountActivity;
  scope?: { window: { key: string; startUtc: string; endUtc: string }; windowed: string[]; allTime: string[] };
  windowed?: { evidenceCreated: number; reportsGenerated: number };
  usersWithEvidence: number;
  totalEvidence: number;
  reportsGenerated: number;
  /**
   * ADM-009 — ACCOUNT tiers. An Entitlement row is keyed by userId, so every
   * number here counts USERS. The old field was named `subscriptionBreakdown`
   * and its `team` value was rendered as "Team-Plan Workspaces", which it has
   * never been.
   */
  accountTierBreakdown: {
    free: number;
    payg: number;
    pro: number;
    team: number;
  };
  evidenceByType: {
    photos: number;
    videos: number;
    documents: number;
    other: number;
  };
  billing: {
    activeSubscriptions: number;
    trialingSubscriptions: number;
    pastDueSubscriptions: number;
    canceledSubscriptions: number;
    successfulPayments: number;
    failedPayments: number;
    refundedPayments: number;
    /** ADM-012 — one total PER CURRENCY. Never one cross-currency sum. */
    grossRevenueByCurrency: Array<{
      currency: string;
      amountCents: number;
      payments: number;
    }>;
  };
  /** ADM-004 — LIVE workspaces only. Closed workspaces are excluded. */
  workspaces: {
    total: number;
    active: number;
    pastDue: number;
    canceled: number;
    inactive: number;
    overSeatLimit: number;
  };
  workspaceHealth: {
    storageNearLimitTeams: number;
    storageLimitReachedTeams: number;
    seatNearLimitTeams: number;
    seatLimitReachedTeams: number;
  };
};

type GeoItem = {
  name: string | null;
  count: number;
  share?: number;
  countryCode?: string | null;
  normalized?: string | null;
};

type GeographyResponse = {
  total?: number;
  countries: GeoItem[];
  cities: GeoItem[];
};

type TopPage = {
  path: string | null;
  routeType?: string | null;
  views: number;
  share?: number;
};

type RecentEvent = {
  eventType: string;
  label?: string;
  eventClass?: string | null;
  routeType?: string | null;
  severity?: string | null;
  path: string | null;
  country: string | null;
  countryCode?: string | null;
  city: string | null;
  cityNormalized?: string | null;
  createdAt: string;
  sessionId?: string | null;
  userId?: string | null;
  /**
   * PRA-A-08 — whose event it was, resolved by the API in one batched read.
   * Null with no userId: guest or anonymous traffic. Optional: an older API
   * does not send it.
   */
  account?: { kind: "ACCOUNT" | "GUEST" | "CLOSED" | "MISSING"; email: string | null; href: string | null } | null;
};

/** PRA-A-08 — the Account cell: an address that opens the person, or what the row is instead. */
function RecentEventAccount({ e }: { e: RecentEvent }) {
  if (!e.userId) {
    return <span style={{ color: "var(--ink-muted)" }}>Guest or anonymous (no account)</span>;
  }
  const a = e.account;
  if (!a) return <span style={{ color: "var(--ink-muted)" }}>Account not resolved</span>;
  if (a.kind === "GUEST") return <span style={{ color: "var(--ink-muted)" }}>Guest identity (not an account)</span>;
  if (a.kind === "MISSING") return <span style={{ color: "var(--ink-muted)" }}>Account no longer exists</span>;
  if (a.kind === "CLOSED") {
    return a.href ? <Link href={a.href}>Closed account</Link> : <span>Closed account</span>;
  }
  return a.href ? (
    <Link href={a.href} style={{ overflowWrap: "anywhere" }} data-testid="admin-recent-account-link">
      {a.email ?? "Account (no address)"}
    </Link>
  ) : (
    <span>{a.email ?? "Account (no address)"}</span>
  );
}

type TrendPoint = {
  date: string;
  pageViews: number;
  sessions: number;
  eventType?: string | null;
};

type FunnelStep = {
  key: string;
  label: string;
  /** Null when the stage is not instrumented. Never 0 for an absent emitter. */
  count: number | null;
  measured: boolean;
  notMeasuredReason: string | null;
  conversionFromPrevious: number | null;
  dropOffFromPrevious: number | null;
};

type AdminBundle = {
  summary: AdminSummary;
  geography: GeographyResponse;
  pages: TopPage[];
  recent: RecentEvent[];
  trends: TrendPoint[];
  funnel: FunnelStep[];
};

type DateRangeKey = "24h" | "7d" | "30d";

const DATE_RANGES: ReadonlyArray<{ key: DateRangeKey; label: string }> = [
  { key: "24h", label: "24 hours" },
  { key: "7d", label: "7 days" },
  { key: "30d", label: "30 days" },
];

// ---------------------------------------------------------------------------
// Presentation helpers (token-driven; no hard-coded pearl palette).
// ---------------------------------------------------------------------------

/* "var(--ink-muted)" is gone: MetricTile now renders through AdmKpi, which owns the
   muted ink for its label and its non-value states, and the not-connected
   rows render through AdmInline. Nothing left in this file sets it by hand. */

function formatTimestamp(value: string) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return formatUserDateTime(value);
}

function formatCount(value: number | null | undefined) {
  if (value == null || Number.isNaN(value)) return null;
  return new Intl.NumberFormat().format(value);
}

type BadgeTone = "verified" | "pending" | "risk" | "neutral" | "governance" | "info";

function eventSeverityTone(severity?: string | null): BadgeTone {
  const value = (severity ?? "").toLowerCase();
  if (value === "high" || value === "critical") return "risk";
  if (value === "medium" || value === "warning") return "pending";
  // OA-37 — a low, informational or UNRECOGNISED severity is not "verified".
  // Green is a claim; an unknown word does not get to make it.
  return "neutral";
}

/**
 * A TOP-LINE METRIC TILE, THROUGH THE CANONICAL KPI SURFACE.
 *
 * WHAT IT USED TO BE, AND WHY THAT SHOWED. A bare `Card` with four
 * inline-styled divs and no height floor, so the tile carrying a "View records"
 * link stood ~40px taller than the tile beside it and a row of eleven peers
 * read as a row of accidents. Its label had no reserved height either, so
 * "TEAM-TIER ACCOUNTS" wrapping to two lines pushed its own number below its
 * neighbour's.
 *
 * `AdmKpi` owns all of that: a 112px floor, a two-line label reservation, a
 * clamped context line, and the honest non-value states rendered as WORDS at
 * body size rather than as a 30px em-dash.
 *
 * THE HONESTY THIS TILE ALREADY HAD IS PRESERVED EXACTLY. `value === null`
 * still means "not present in the analytics bundle" and still says so rather
 * than fabricating a number; it is simply now the same "Not measured" the rest
 * of the console renders, instead of a dash this page invented for itself.
 */
function MetricTile({
  label,
  value,
  sub,
  tone,
  href,
}: {
  label: string;
  value: string | null;
  sub?: string;
  /**
   * Only ever passed when the VALUE is the condition. The KPI surface refuses
   * a tone on a measured zero regardless of what a caller passes, which is the
   * rule that removed the eleven coloured zeros from the Control Center.
   */
  tone?: "critical" | "attention" | "healthy";
  /**
   * §1.1 — an actionable aggregate leads to its records. A tile without one is
   * a terminal number, which is the defect class this remediation removes; the
   * prop is optional only because a few tiles here (page views, session counts)
   * genuinely have no record list behind them.
   */
  href?: string;
}) {
  const measured = value != null;
  return (
    <AdmKpi
      label={label}
      value={measured ? value : "Not measured"}
      state={measured ? "VALUE" : "NOT_MEASURED"}
      tone={tone}
      context={measured ? sub : "This signal is not in the analytics bundle."}
      href={measured ? href : undefined}
    />
  );
}

const CHANNEL_LABEL: Record<string, string> = {
  web: "web",
  native: "mobile app",
  extension: "browser extension",
  unknown: "channel not recorded",
};

/**
 * OA-03 — what "active" means, what is left out, and how far back the records
 * go. Shown under the windowed tiles, always: a count nobody can interpret is
 * how "18 active" came to be read as "18 people used the product this week".
 */
function ActivityDefinition({ activity }: { activity: AccountActivity | null }) {
  if (!activity) {
    return (
      <p className="adm-help" data-testid="admin-activity-definition" style={{ marginTop: 12 }}>
        This API version does not report activity for a selected period, so the windowed figures above read “Not
        measured” rather than repeating an all-time number.
      </p>
    );
  }
  const c = activity.coverage;
  return (
    <div data-testid="admin-activity-definition" style={{ marginTop: 12, display: "grid", gap: 6 }}>
      <p className="adm-help" style={{ margin: 0 }}>
        <strong>Active accounts:</strong> {activity.definition}
      </p>
      <p className="adm-help" style={{ margin: 0 }}>
        <strong>Not counted:</strong> {activity.exclusions.join("; ")}.
      </p>
      {activity.bySource ? (
        <p className="adm-help" style={{ margin: 0 }} data-testid="admin-activity-by-source">
          <strong>Shown by:</strong> {activity.bySource.signIns} signed in · {activity.bySource.evidenceCaptured} captured
          evidence · {activity.bySource.reportsRequested} requested a report · {activity.bySource.activityEvents} have a
          signed-in activity event. One account can appear under several; the total counts each account once.
        </p>
      ) : null}
      <p className="adm-help" style={{ margin: 0 }} data-testid="admin-activity-coverage" data-window-covered={c.windowFullyCovered ? "true" : "false"}>
        <strong>How far back the records go:</strong>{" "}
        {c.sources && c.sources.length > 0
          ? c.sources
              .map((s) => `${s.label} from ${s.startAtUtc ? formatUserDateTime(s.startAtUtc) : "no record yet"}`)
              .join("; ")
          : `sign-ins from ${c.signInRecordsStartAtUtc ? formatUserDateTime(c.signInRecordsStartAtUtc) : "no sign-in recorded yet"}; signed-in activity from ${c.activityEventsStartAtUtc ? formatUserDateTime(c.activityEventsStartAtUtc) : "no activity recorded yet"}`}
        ; registration channel from{" "}
        {c.registrationChannelStartAtUtc
          ? formatUserDateTime(c.registrationChannelStartAtUtc)
          : "not recorded for any account yet (older accounts are “channel not recorded”)"}
        .{" "}
        {c.windowFullyCovered
          ? "The selected period is fully inside these records."
          : "The selected period starts before these records do, so the figures above cover only the part of the period that has records. Nothing is estimated for the time before."}
      </p>
      {(c.limitations ?? []).map((l) => (
        <p key={l} className="adm-help" style={{ margin: 0 }}>
          {l}
        </p>
      ))}
    </div>
  );
}

// A small labelled distribution row (subscription mix, evidence mix, …).
function StatRow({ label, value, tone }: { label: string; value: number; tone: BadgeTone }) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 12,
        padding: "10px 12px",
        borderRadius: 10,
        border: "1px solid var(--border-subtle)",
        background: "var(--surface-muted)",
      }}
    >
      <span style={{ fontSize: 13.5, fontWeight: 600, color: "var(--ink-primary)" }}>{label}</span>
      {/* OA-37 — tone from the value's state: a count of zero is neutral, so
          "limit reached: 0" is not painted as an alarm. */}
      <Badge tone={value > 0 ? tone : "neutral"}>{formatCount(value) ?? "0"}</Badge>
    </div>
  );
}

/**
 * AN HONEST "WE DO NOT COLLECT THIS SIGNAL" ROW.
 *
 * It was a `Card` with a title wrapping an `EmptyState` — two bordered
 * surfaces, a 40px icon disc and ~190px of height, twice, side by side, to say
 * two sentences. Referrers and traffic-by-source are signals the analytics
 * bundle genuinely does not provide and saying so is right; saying so in a
 * panel the size of the populated panel beside it is what made this page read
 * as mostly empty.
 *
 * The heading stays, because "Not connected" with no subject is not an answer.
 */
function NotConnectedSignal({ title, signal }: { title: string; signal: string }) {
  return (
    <div className="adm-stack" data-gap="tight">
      <span className="adm-subhead">{title}</span>
      <AdmInline state="not-measured" label="Not connected">
        <span data-testid="admin-signal-not-connected">{signal}</span>
      </AdmInline>
    </div>
  );
}

/**
 * How many recent events the overview shows.
 *
 * It was a bare `.slice(0, 25)` in the JSX with nothing on screen saying so,
 * which made the newest 25 read as the activity.
 */
const RECENT_EVENT_ROWS = 25;

export default function AdminDashboardPage() {
  const { addToast } = useToast();
  const [loading, setLoading] = useState(true);
  /**
   * THE RANGE IS PART OF THE ADDRESS.
   *
   * Same defect the analytics window had, on the other time control in the
   * console: every figure on this page is a figure FOR a range, and the range
   * lived in `useState` alone. "Traffic is up" is not a claim anybody can
   * check without knowing over what, so a link to this dashboard that drops
   * the range is a link to a different reading than the sender had.
   *
   * Seeded from the URL and validated against `DATE_RANGES` — a hand-edited
   * value falls back to the default rather than being sent to the API — and
   * written back by `useUrlFilterSync`, which lands in the same tick the read
   * starts rather than after it.
   */
  const initialRange = useSearchParams()?.get("dateRange");
  const [dateRange, setDateRange] = useState<DateRangeKey>(() =>
    DATE_RANGES.some((r) => r.key === initialRange)
      ? (initialRange as DateRangeKey)
      : "7d",
  );
  useUrlFilterSync("/admin/dashboard", { dateRange });
  const [bundle, setBundle] = useState<AdminBundle | null>(null);
  /**
   * ADM-P2-002 — "Analytics not connected … once product events are recorded"
   * hedges better than its siblings but still tells the operator the window
   * held no events, on a read that never completed.
   */
  const [failure, setFailure] = useState<AdminReadFailure | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    const run = async () => {
      try {
        setLoading(true);
        const data = await apiFetch(
          `/v1/admin/analytics/dashboard?dateRange=${dateRange}`,
        );
        setBundle(data ?? null);
        setFailure(null);
      } catch (err) {
        const classified = classifyAdminReadFailure(
          err,
          ADMIN_FAILURE_COPY["/admin/dashboard"],
          toSafeUserError,
        );
        setBundle(null);
        setFailure(classified);
        addToast(classified.message, "error");
      } finally {
        setLoading(false);
      }
    };

    void run();
  }, [addToast, dateRange, reloadNonce]);

  // -------------------------------------------------------------------------
  // Top-line metrics — every value below is REAL, read directly from
  // `bundle.summary`. Where a metric is genuinely absent from the bundle
  // (storage total, demo / contact-sales requests, enterprise customers)
  // we pass `value: null` so MetricTile renders an honest "Not measured".
  // -------------------------------------------------------------------------
  /**
   * THE TILE LIST.
   *
   * IT USED TO CARRY AN `accent` OF "var(--ink-primary)" ON EIGHT OF THE ELEVEN TILES.
   * That navy is not a token, it appears nowhere else in the product, and it
   * was applied to the metric NAME rather than earned by the metric VALUE — so
   * "Total Users" and "Reports Generated" were painted the same deliberate
   * colour whether they read 6 or 0. Colour that means nothing teaches a reader
   * to stop reading colour, which is how the one figure that IS a condition
   * gets missed.
   *
   * The tiles now use the canonical ink, and a tone is passed only where the
   * value itself is the condition. `AdmKpi` refuses one on a measured zero.
   */
  /**
   * OA-03 / OA-43 — THE FIGURES THAT FOLLOW THE SELECTED WINDOW.
   *
   * "Active users", "Evidence created" and "Reports generated" sat in one grid
   * captioned "global platform totals" on a page whose header says its figures
   * are for the selected window, and none of them moved when the window did.
   * They are two different kinds of number, so they are two sections: this one
   * changes with the 24 hours / 7 days / 30 days selector, the next one never
   * does, and each says which it is.
   */
  const windowedMetrics = useMemo(() => {
    if (!bundle) return [];
    const s = bundle.summary;
    const a = s.activity ?? null;
    const channels = a
      ? (["web", "native", "extension", "unknown"] as const)
          .map((c) => ({ c, n: a.newRegistrationsByChannel?.[c] ?? 0 }))
          .filter((x) => x.n > 0)
          .map((x) => `${formatCount(x.n)} ${CHANNEL_LABEL[x.c]}`)
          .join(" · ")
      : "";
    return [
      {
        label: "Active accounts",
        // An API that does not window this figure has nothing truthful to
        // put here; the all-time reading is not shown under a window heading.
        value: a ? formatCount(a.activeRegisteredAccounts) : null,
        sub: a
          ? `${formatCount(a.signedInAccounts)} signed in · ${formatCount(a.actedAccounts)} did something while signed in`
          : undefined,
        href: "/admin/users",
      },
      {
        label: "New registrations",
        value: a ? formatCount(a.newRegistrations) : null,
        sub: a ? (a.newRegistrations === 0 ? "No account was created in this period" : channels || "Channel not recorded") : undefined,
        href: "/admin/users",
      },
      {
        label: "Evidence created",
        value: s.windowed ? formatCount(s.windowed.evidenceCreated) : null,
        sub: "Live evidence items created in this period",
      },
      {
        label: "Reports generated",
        value: s.windowed ? formatCount(s.windowed.reportsGenerated) : null,
        sub: "Verification reports produced in this period",
      },
    ];
  }, [bundle]);

  const metrics = useMemo(() => {
    if (!bundle) return [];
    const s = bundle.summary;
    return [
      {
        // OA-05 — accounts: registered and not closed. The same population
        // People lists by default and Overview calls "Accounts".
        label: "Accounts",
        value: formatCount(s.totalUsers),
        sub:
          s.unverifiedUsers === undefined
            ? "Registered accounts"
            : `Registered, not closed · ${formatCount(s.unverifiedUsers)} not verified`,
        href: "/admin/users",
      },
      {
        label: "Guest identities",
        value: formatCount(s.guestUsers),
        sub: "Historical guest sign-ins. Not accounts.",
        href: "/admin/users?population=guest",
      },
      {
        label: "Closed accounts",
        value: s.closedUsers === undefined ? null : formatCount(s.closedUsers),
        sub: "Access ended. Kept for attribution.",
        href: "/admin/users?population=closed",
      },
      {
        label: "Live Workspaces",
        value: formatCount(s.workspaces.total),
        sub: `${formatCount(s.workspaces.active) ?? "not measured"} billing active · ${formatCount(s.workspaces.pastDue) ?? "not measured"} past due`,
        href: "/admin/workspaces?lifecycle=LIVE",
      },
      {
        // ADM-009 — an Entitlement is per USER. Labelled for what it counts.
        label: "Team-tier Accounts",
        value: formatCount(s.accountTierBreakdown.team),
        sub: "People holding an active Team entitlement",
        href: "/admin/users?tier=TEAM",
      },
      {
        label: "Evidence, all time",
        value: formatCount(s.totalEvidence),
        sub: `${formatCount(s.usersWithEvidence) ?? "not measured"} owners with evidence`,
      },
      {
        label: "Reports, all time",
        value: formatCount(s.reportsGenerated),
        sub: "Every verification report ever produced",
      },
      // ADM-012 — gross revenue is reported per currency on the Overview and
      // in Billing. A single tile cannot honestly show several currencies, so
      // this one links there instead of picking one and mislabelling it.
      {
        label: "Successful Payments",
        value: formatCount(s.billing.successfulPayments),
        sub: `Across ${s.billing.grossRevenueByCurrency.length} currenc${
          s.billing.grossRevenueByCurrency.length === 1 ? "y" : "ies"
        } — see Billing for totals`,
        href: "/admin/billing",
      },
      {
        label: "Active Subscriptions",
        value: formatCount(s.billing.activeSubscriptions),
        sub: `${formatCount(s.billing.trialingSubscriptions) ?? "not measured"} trialing · ${formatCount(s.billing.pastDueSubscriptions) ?? "not measured"} past due`,
      },
      {
        // Storage total is NOT part of the analytics bundle — kept honest.
        label: "Storage Used",
        value: null as string | null,
        sub: undefined,
      },
      {
        // Demo / contact-sales requests are a separate admin surface, not in
        // this analytics bundle — kept honest rather than fabricated.
        label: "Demo / Sales Requests",
        value: null as string | null,
        sub: undefined,
      },
    ];
  }, [bundle]);

  const accountTierMix = useMemo(() => {
    if (!bundle) return [];
    const b = bundle.summary.accountTierBreakdown;
    return [
      { label: "Free", value: b.free, tone: "neutral" as BadgeTone },
      { label: "Pay-as-you-go", value: b.payg, tone: "info" as BadgeTone },
      { label: "Pro", value: b.pro, tone: "info" as BadgeTone },
      { label: "Team", value: b.team, tone: "governance" as BadgeTone },
    ];
  }, [bundle]);

  const evidenceMix = useMemo(() => {
    if (!bundle) return [];
    const e = bundle.summary.evidenceByType;
    return [
      { label: "Photos", value: e.photos, tone: "info" as BadgeTone },
      { label: "Videos", value: e.videos, tone: "info" as BadgeTone },
      { label: "Documents", value: e.documents, tone: "pending" as BadgeTone },
      { label: "Other", value: e.other, tone: "neutral" as BadgeTone },
    ];
  }, [bundle]);

  const workspaceHealth = useMemo(() => {
    if (!bundle) return [];
    const w = bundle.summary.workspaceHealth;
    const t = bundle.summary.workspaces;
    return [
      { label: "Storage near limit", value: w.storageNearLimitTeams, tone: "pending" as BadgeTone },
      { label: "Storage limit reached", value: w.storageLimitReachedTeams, tone: "risk" as BadgeTone },
      { label: "Seats near limit", value: w.seatNearLimitTeams, tone: "pending" as BadgeTone },
      { label: "Seat limit reached", value: w.seatLimitReachedTeams, tone: "risk" as BadgeTone },
      { label: "Over seat limit", value: t.overSeatLimit, tone: "risk" as BadgeTone },
      { label: "Billing canceled", value: t.canceled, tone: "neutral" as BadgeTone },
    ];
  }, [bundle]);

  const rangeAction = (
    <div
      role="group"
      aria-label="Analytics date range"
      data-testid="admin-date-range"
      style={{
        display: "inline-flex",
        gap: 4,
        padding: 4,
        borderRadius: 12,
        border: "1px solid var(--border-default)",
        background: "var(--surface-muted)",
      }}
    >
      {DATE_RANGES.map((r) => {
        const active = r.key === dateRange;
        return (
          <button
            key={r.key}
            type="button"
            data-range={r.key}
            aria-pressed={active}
            disabled={loading}
            onClick={() => setDateRange(r.key)}
            style={{
              appearance: "none",
              cursor: loading ? "not-allowed" : "pointer",
              border: "1px solid transparent",
              borderRadius: 9,
              // 44px touch floor: the matrix measured these range switches at
              // 36px, and they are the only way to change what the dashboard
              // shows.
              minHeight: 44,
              padding: "7px 14px",
              fontSize: 13,
              fontWeight: 650,
              color: active ? "var(--ink-primary)" : "var(--ink-secondary)",
              background: active ? "var(--surface-card)" : "transparent",
              boxShadow: active
                ? "var(--shadow-card)"
                : "none",
            }}
          >
            {r.label}
          </button>
        );
      })}
    </div>
  );

  return (
    <PageShell width="full">
      <PageHeader
        eyebrow="Platform admin"
        title="Platform Analytics"
        subtitle="Product activity, geography, funnel and platform events. Figures under “In the selected period” follow the 24 hours / 7 days / 30 days selector; figures under “All time” never do. Every number is read live from the analytics bundle."
        primaryAction={rangeAction}
      />


      {loading ? (
        <PageSection>
          <div
            style={{
              display: "grid",
              gap: 16,
              gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))",
            }}
          >
            {Array.from({ length: 8 }).map((_, i) => (
              <Card key={i} padding="comfortable" data-testid="admin-loading-tile">
                {/* The console's own skeleton, which is shaped like the KPI
                    that replaces it and stops animating under
                    prefers-reduced-motion. This tile had written the shimmer
                    gradient out by hand, so it was the one skeleton in the
                    console that kept moving for a person who had asked
                    everything else to stop. */}
                <AdmSkeleton shape="value" />
                <AdmSkeleton shape="line" />
              </Card>
            ))}
          </div>
        </PageSection>
      ) : failure ? (
        <PageSection>
          <Card variant="empty" padding="none">
            <AdmReadFailure
              failure={failure}
              onRetry={() => setReloadNonce((n) => n + 1)}
            />
          </Card>
        </PageSection>
      ) : !bundle ? (
        <PageSection>
          <Card variant="empty" padding="none">
            <EmptyState variant="inline"
              framed
              data-testid="admin-analytics-not-connected"
              title="Analytics not connected"
              purpose="No analytics bundle was returned for this period. Platform analytics are fed by the AnalyticsEvent table — once product events are recorded for this window, top-line metrics, geography, funnel and recent activity will appear here."
            />
          </Card>
        </PageSection>
      ) : (
        <>
          {/* -----------------------------------------------------------------
              Top-line metrics — REAL values from bundle.summary; absent
              signals render an honest "Not measured".
          ------------------------------------------------------------------ */}
          {/* -----------------------------------------------------------------
              OA-03 / OA-43 — figures that FOLLOW the selected window.
          ------------------------------------------------------------------ */}
          <PageSection
            title={`In the selected period — last ${DATE_RANGES.find((r) => r.key === dateRange)?.label ?? dateRange}`}
            description="These figures change with the period selector above."
          >
            <div
              data-testid="admin-windowed-metric-grid"
              data-window={dateRange}
              style={{
                display: "grid",
                gap: 16,
                gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))",
              }}
            >
              {windowedMetrics.map((m) => (
                <MetricTile
                  key={m.label}
                  label={m.label}
                  value={m.value}
                  sub={m.sub}
                  href={"href" in m ? (m as { href?: string }).href : undefined}
                />
              ))}
            </div>
            <ActivityDefinition activity={bundle.summary.activity ?? null} />
          </PageSection>

          <PageSection
            title="All time"
            description="Platform totals since the beginning. They do not change with the period selector. Values not present in the analytics bundle are shown as “Not measured”, never estimated."
          >
            <div
              data-testid="admin-metric-grid"
              style={{
                display: "grid",
                gap: 16,
                gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))",
              }}
            >
              {metrics.map((m) => (
                <MetricTile
                  key={m.label}
                  label={m.label}
                  value={m.value}
                  sub={m.sub}
                  href={"href" in m ? (m as { href?: string }).href : undefined}
                />
              ))}
            </div>
          </PageSection>

          {/* -----------------------------------------------------------------
              Geography — REAL from bundle.geography.countries.
          ------------------------------------------------------------------ */}
          <PageSection
            title="Geography"
            description="Country-level traffic recorded in the AnalyticsEvent table for this window."
          >
            {bundle.geography.countries.length === 0 ? (
              /* ONE surface, not two. A dashed Card wrapping a framed
                 EmptyState drew two borders and a 40px icon disc across the
                 full page width to say one sentence. */
              <EmptyState
                variant="inline"
                framed
                data-testid="admin-geography-empty"
                title="No geographic traffic recorded"
                // The period selector narrows this table, so its empty state
                // says the SELECTION is empty, not that no traffic exists.
                purpose="No country-tagged analytics events match the selected period. Choose a longer period above to look further back."
              />
            ) : (
              <DataTable
                ariaLabel="Traffic by country"
                columns={[
                  { key: "name", header: "Country", render: (c: GeoItem) => c.name ?? "Region unavailable" },
                  {
                    key: "countryCode",
                    header: "Code",
                    render: (c: GeoItem) => c.countryCode ?? "—",
                    nowrap: true,
                  },
                  {
                    key: "count",
                    header: "Events",
                    align: "right",
                    nowrap: true,
                    render: (c: GeoItem) => formatCount(c.count) ?? "0",
                  },
                  {
                    key: "share",
                    header: "Share",
                    align: "right",
                    nowrap: true,
                    render: (c: GeoItem) =>
                      c.share != null ? `${c.share.toFixed(1)}%` : "—",
                  },
                ]}
                rows={bundle.geography.countries}
                getRowId={(c, i) => `${c.countryCode ?? c.name ?? "row"}-${i}`}
              />
            )}
          </PageSection>

          {/* -----------------------------------------------------------------
              Top pages + Funnel — REAL from bundle.pages / bundle.funnel.
          ------------------------------------------------------------------ */}
          <PageSection title="Traffic & conversion">
            <div
              style={{
                display: "grid",
                gap: 16,
                gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
                /* START, not stretch. A content panel is as tall as its
                   content; only a row of peer TILES earns equal height. */
                alignItems: "start",
              }}
            >
              <Card title="Top pages" subtitle="Most-viewed routes in this window." padding="comfortable">
                {bundle.pages.length === 0 ? (
                  <EmptyState variant="inline"
                    compact
                    data-testid="admin-pages-empty"
                    title="No page views recorded"
                    purpose="No page_view events were captured for the selected period."
                  />
                ) : (
                  <DataTable
                    ariaLabel="Top pages"
                    columns={[
                      { key: "path", header: "Route", render: (p: TopPage) => p.path ?? "Path unavailable" },
                      {
                        key: "routeType",
                        header: "Type",
                        nowrap: true,
                        render: (p: TopPage) => (
                          <Badge tone="neutral" subtle>
                            {p.routeType ?? "unspecified"}
                          </Badge>
                        ),
                      },
                      {
                        key: "views",
                        header: "Views",
                        align: "right",
                        nowrap: true,
                        render: (p: TopPage) => formatCount(p.views) ?? "0",
                      },
                      {
                        key: "share",
                        header: "Share",
                        align: "right",
                        nowrap: true,
                        render: (p: TopPage) =>
                          p.share != null ? `${p.share.toFixed(1)}%` : "—",
                      },
                    ]}
                    rows={bundle.pages}
                    getRowId={(p, i) => `${p.path ?? "path"}-${i}`}
                  />
                )}
              </Card>

              <Card
                title="Conversion funnel"
                subtitle="Progression from page views to reports."
                padding="comfortable"
              >
                {bundle.funnel.length === 0 ? (
                  <EmptyState variant="inline"
                    compact
                    data-testid="admin-funnel-empty"
                    title="No funnel data"
                    purpose="No funnel events were captured for the selected period."
                  />
                ) : (
                  <div style={{ display: "grid", gap: 10 }} data-testid="admin-funnel">
                    {bundle.funnel.map((step, idx) => (
                      <div
                        key={step.key}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 12,
                          padding: "12px 14px",
                          borderRadius: 10,
                          border: "1px solid var(--border-subtle)",
                          background: "var(--surface-muted)",
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 13.5, fontWeight: 650, color: "var(--ink-primary)" }}>
                            {idx + 1}. {step.label}
                          </div>
                          {/*
                            An UNINSTRUMENTED stage is not a drop-off.
                            This read "0% conversion · 100% drop-off" for a
                            stage whose event nothing emits — reporting a total
                            product collapse where the truth was a missing
                            measurement.
                          */}
                          <div
                            style={{ fontSize: 12, color: "var(--ink-secondary)", marginTop: 2 }}
                            data-funnel-state={step.measured ? "MEASURED" : "NOT_MEASURED"}
                          >
                            {!step.measured
                              ? (step.notMeasuredReason ??
                                "Not measured — this stage is not instrumented.")
                              : idx === 0
                                ? "Entry step"
                                : step.conversionFromPrevious != null
                                  ? `${step.conversionFromPrevious}% conversion · ${step.dropOffFromPrevious ?? 0}% drop-off`
                                  : "Not comparable — the previous stage was not measured."}
                          </div>
                        </div>
                        <div
                          style={{
                            fontSize: 20,
                            fontWeight: 750,
                            letterSpacing: "-0.02em",
                            color: "var(--ink-primary)",
                            flexShrink: 0,
                          }}
                        >
                          {/* No number, rather than a zero standing in for one. */}
                          {step.measured && typeof step.count === "number"
                            ? (formatCount(step.count) ?? "0")
                            : "—"}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            </div>
          </PageSection>

          {/* -----------------------------------------------------------------
              Signals NOT in the analytics bundle — kept explicitly honest.
          ------------------------------------------------------------------ */}
          <PageSection
            title="Additional signals"
            description="These signals are not part of the current analytics bundle and are shown as not connected rather than estimated."
          >
            <div
              style={{
                display: "grid",
                gap: 16,
                gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
                /* START, not stretch. A content panel is as tall as its
                   content; only a row of peer TILES earns equal height. */
                alignItems: "start",
              }}
            >
              <NotConnectedSignal
                title="Referrers"
                signal="The analytics source does not record referrer attribution for this dashboard."
              />
              <NotConnectedSignal
                title="Traffic by source"
                signal="Channel / source breakdown is not configured for this analytics signal."
              />
            </div>
          </PageSection>

          {/* -----------------------------------------------------------------
              Distributions — REAL from bundle.summary.
          ------------------------------------------------------------------ */}
          <PageSection title="Distributions">
            <div
              style={{
                display: "grid",
                gap: 16,
                gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
                /* START, not stretch. A content panel is as tall as its
                   content; only a row of peer TILES earns equal height. */
                alignItems: "start",
              }}
            >
              <Card
                title="Account tier mix"
                subtitle="People holding an active entitlement on each tier — accounts, not workspaces."
                padding="comfortable"
              >
                <div style={{ display: "grid", gap: 8 }} data-testid="admin-subscription-mix">
                  {accountTierMix.map((s) => (
                    <StatRow key={s.label} label={s.label} value={s.value} tone={s.tone} />
                  ))}
                </div>
              </Card>

              <Card title="Evidence type mix" subtitle="Stored evidence by media type." padding="comfortable">
                <div style={{ display: "grid", gap: 8 }} data-testid="admin-evidence-mix">
                  {evidenceMix.map((e) => (
                    <StatRow key={e.label} label={e.label} value={e.value} tone={e.tone} />
                  ))}
                </div>
              </Card>

              <Card
                title="Workspace health"
                subtitle="Storage and seat pressure across workspaces."
                padding="comfortable"
              >
                <div style={{ display: "grid", gap: 8 }} data-testid="admin-workspace-health">
                  {workspaceHealth.map((h) => (
                    <StatRow key={h.label} label={h.label} value={h.value} tone={h.tone} />
                  ))}
                </div>
              </Card>
            </div>
          </PageSection>

          {/* -----------------------------------------------------------------
              Recent platform activity — REAL from bundle.recent.
          ------------------------------------------------------------------ */}
          <PageSection
            title="Recent platform activity"
            description="Latest captured product events with the account they belong to, route, place, severity and event class. Rows without an account are guest or anonymous traffic."
          >
            {bundle.recent.length === 0 ? (
              <Card variant="empty" padding="none">
                <EmptyState variant="inline"
                  framed
                  compact
                  data-testid="admin-recent-empty"
                  title="No recent activity"
                  purpose="No analytics events were captured for the selected period."
                />
              </Card>
            ) : (
              <DataTable
                ariaLabel="Recent platform activity"
                columns={[
                  {
                    key: "label",
                    header: "Event",
                    render: (e: RecentEvent) => (
                      <span style={{ fontWeight: 600, color: "var(--ink-primary)" }}>
                        {e.label ?? identifierLabel(e.eventType)}
                      </span>
                    ),
                  },
                  {
                    key: "account",
                    header: "Account",
                    render: (e: RecentEvent) => <RecentEventAccount e={e} />,
                  },
                  {
                    key: "severity",
                    header: "Severity",
                    nowrap: true,
                    render: (e: RecentEvent) => (
                      <Badge tone={eventSeverityTone(e.severity)} subtle>
                        {identifierLabel(e.severity ?? "info")}
                      </Badge>
                    ),
                  },
                  {
                    key: "path",
                    header: "Route",
                    render: (e: RecentEvent) => e.path ?? "No path",
                  },
                  {
                    key: "location",
                    header: "Location",
                    render: (e: RecentEvent) => e.city ?? e.country ?? "No location",
                  },
                  {
                    key: "createdAt",
                    header: "When",
                    nowrap: true,
                    render: (e: RecentEvent) => formatTimestamp(e.createdAt),
                  },
                ]}
                rows={bundle.recent.slice(0, RECENT_EVENT_ROWS)}
                getRowId={(e, i) => `${e.eventType}-${e.createdAt}-${i}`}
              />
            )}
            {/* The slice is the PAGE's, so the page owns the disclosure. It
                was a bare `.slice(0, 25)` with nothing on screen saying so. */}
            <ResultCount
              shown={Math.min(bundle.recent.length, RECENT_EVENT_ROWS)}
              cap={RECENT_EVENT_ROWS}
              noun="recent event"
              data-testid="admin-dashboard-recent-count"
            />
          </PageSection>
        </>
      )}
    </PageShell>
  );
}
