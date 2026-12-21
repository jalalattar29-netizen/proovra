/**
 * PROOVRA Home — operational command surface components.
 *
 * This is NOT a second sidebar. Every widget answers a practical work
 * question (what needs action, what's waiting, what failed, what's ready,
 * what's trustworthy, what changed) and is wired to a real view-model
 * slice. No static marketing copy, no fabricated values, no nav-duplicate
 * header CTAs. Inline actions are used where a real flow exists today
 * (failed-delivery retry); everything else deep-links to the working
 * route and is flagged as a navigation fallback in the view model.
 */

"use client";
import { useExpansionCopy } from "../../lib/expansion-copy/use-expansion-copy";

import Link from "next/link";
import { useState, type ReactNode } from "react";

import { dict, fillCopy } from "@proovra/shared/i18n";

import { useT, type TranslationKey } from "../../app/providers";
import { apiFetch } from "../../lib/api";
import { formatUserDate } from "../../lib/date";
import { describeArtifactDownloadFailure } from "../../lib/evidence/report-download-feedback";
import { ARTIFACT_WINDOW_BLOCKED_MESSAGE, openPendingArtifactWindow } from "../../lib/evidence/artifact-window";

import type {
  ActiveMatterRow,
  ActivityGroup,
  CaseHealthSummary,
  ChecklistStep,
  HeroAction,
  IntakePipeline,
  ReportProduction,
  StorageUsage,
  TeamWork,
  TrustState,
  VerificationHealth,
  WorkspaceHealthMetric,
} from "./home-view-model";
import {
  ANALYTICS_PALETTE,
  HOME_COLORS,
  HOME_SEMANTIC,
  HOME_TINTS,
  homeCardCtaStyle,
  homeCardHeaderStyle,
  homeCardTitleStyle,
  homeChipStyle,
  homeOpsRowStyle,
  homeOuterCardStyle,
  homeSecondaryButtonStyle,
  infoTextStyle,
  successBadgeStyle,
  successTextStyle,
  toneColor,
  type HomeTone,
} from "./home-theme";

// ============================================================================
// Local visual helpers (Phase HOME-DENSITY — pure presentational)
// ============================================================================

/** Cap for how many list rows any Home module renders by default. Purely a
 * RENDER cap — the underlying data/counts are untouched (summary tiles and
 * "view all" footers still reflect the full totals). */
const HOME_PREVIEW_LIMIT = 3;

/** INTAKE SHOWS FIVE.
 *
 * The pipeline card had the same three-row cap as its neighbours, and three is
 * too few to read the shape of an intake queue: a workspace with seven active
 * links showed three and a "View intake" footer, so the card answered "are the
 * links moving?" with a sample too small to tell.
 *
 * The projection already supplies five — `home-view-model` slices the links to
 * five upstream — so nothing is fetched differently and no count changes. This
 * is only how many of the rows already in hand get rendered. Fewer than five
 * still renders fewer; nothing is padded. */
const INTAKE_PREVIEW_LIMIT = 5;

/** The dictionary's `t`, as the Home helpers take it. */
type HomeT = (key: TranslationKey) => string;

/** English `t` for helpers called without one (tests, non-React callers). */
const englishHomeT: HomeT = (key) => dict.en[key];

/**
 * B2A-F-12 — a view-model label for a FIXED key (a KPI, a stage, a metric, a
 * range, an activity group), in the reader's language. Translated only when
 * the projection said exactly the canonical English for that key; any other
 * wording is the projection's own and is shown as written.
 */
export function fixedLabel(t: HomeT, key: TranslationKey | undefined, vmLabel: string): string {
  return key && dict.en[key] === vmLabel ? t(key) : vmLabel;
}

/** MIDDLE-truncate a long identifier / UUID so BOTH the start and end stay
 * legible (e.g. `dd440009-5606-4a44-…-1792a3780fe0`). The full id is always
 * available via a `title=` tooltip and to assistive tech on the row. Purely
 * presentational — keys, hrefs and testids still use the full id. */
function middleTruncate(id: string, head = 18, tail = 8): string {
  if (!id) return id;
  if (id.length <= head + tail + 1) return id;
  return `${id.slice(0, head)}…${id.slice(-tail)}`;
}

/** Shared action-link colour for every "Open verify → / Open reports →
 * / View pipeline → / View all links →" affordance across the Operations
 * cards, with a subtle hover — one consistent accent, never per-card. */
function OpsActionLink({
  href,
  external,
  children,
  extraProps,
  style,
}: {
  href: string;
  external?: boolean;
  children: ReactNode;
  extraProps?: Record<string, unknown>;
  style?: React.CSSProperties;
}) {
  const [hover, setHover] = useState(false);
  const merged: React.CSSProperties = {
    fontSize: 12,
    fontWeight: 650,
    // ONE action blue. This was HOME_ACCENT.ink (#6D28D9), so every
    // "Open verify" / "Open reports" / "View intake" on Home was violet while
    // the same affordance on Notifications and Search is blue.
    color: HOME_COLORS.action,
    textDecoration: hover ? "underline" : "none",
    whiteSpace: "nowrap",
    ...style,
  };
  const handlers = {
    onMouseEnter: () => setHover(true),
    onMouseLeave: () => setHover(false),
  };
  if (external) {
    return (
      <a href={href} style={merged} {...handlers} {...extraProps}>
        {children}
      </a>
    );
  }
  return (
    <Link href={href} style={merged} {...handlers} {...extraProps}>
      {children}
    </Link>
  );
}

/** Equal-height Operations card: SectionCard content laid out as a flex
 * column that fills 100% of a stretched grid cell so all four cards align
 * their headings, summary blocks and bottom edges. Applied via SectionCard's
 * `fill` prop. */
const opsCardFillStyle: React.CSSProperties = {
  height: "100%",
  display: "flex",
  flexDirection: "column",
};

/** Subtle inner-row surface used when an outer card wrapper is made
 * transparent so rows integrate with the page background. */
const innerRowSurfaceStyle: React.CSSProperties = {
  background: "rgba(255, 255, 255, 0.64)",
  border: "1px solid rgba(15, 23, 42, 0.05)",
};

// PHASE 4C (2026-08-22) — `HomeSecondaryLink` removed with the operational
// queue, which was its only caller. The queue was built from the caller's
// own notification feed and rendered as workspace state; see
// home-view-model.ts for why that had to go.

// ============================================================================
// Shared primitives
// ============================================================================

function SectionCard({
  title,
  subtitle,
  cta,
  children,
  testId,
  fill,
}: {
  title: string;
  /** One line under the title. Says what the card covers, not what it is. */
  subtitle?: string;
  cta?: { label: string; href: string } | null;
  children: ReactNode;
  testId?: string;
  /** Equal-height mode: the card fills its stretched grid cell (height:100%)
   * and lays its body out as a growing flex column so siblings align. */
  fill?: boolean;
}) {
  const expansionCopy = useExpansionCopy();
  const t = useT();
  return (
    <section data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      className="home-card"
      data-self-serve-section={testId}
      style={fill ? { ...outerCardStyle, ...opsCardFillStyle } : outerCardStyle}
    >
      <header style={cardHeaderStyle}>
        <div style={{ minWidth: 0 }}>
          <h2 style={cardTitleStyle}>{title}</h2>
          {expansionCopy.text(subtitle ? <p style={cardSubtitleStyle}>{subtitle}</p> : null)}
        </div>
        {expansionCopy.text(cta ? (
          <Link href={cta.href} style={cardCtaStyle}>
            {cta.label} {expansionCopy.text(t("homeArrowForward"))}
          </Link>
        ) : null)}
      </header>
      <div style={fill ? { ...cardBodyStyle, flex: 1, display: "flex", flexDirection: "column" } : cardBodyStyle}>
        {children}
      </div>
    </section>
  );
}

function EmptyState({ children }: { children: ReactNode }) {
  return (
    <p style={{ margin: 0, padding: "12px 0", color: "#5d6d71", fontSize: 13, lineHeight: 1.6 }}>
      {children}
    </p>
  );
}

/** Future-facing variant for expiry labels ("in 3d", "in 5h"). */
function formatRelativeFuture(iso: string, t: HomeT): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return "—";
  const minutes = Math.round((at - Date.now()) / 60000);
  if (minutes <= 0) return t("homeNow");
  if (minutes < 60) return fillCopy(t("homeInMinutes"), { count: minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 24) return fillCopy(t("homeInHours"), { count: hours });
  const days = Math.round(hours / 24);
  if (days < 30) return fillCopy(t("homeInDays"), { count: days });
  return formatUserDate(new Date(at));
}

function formatRelative(iso: string | null, t: HomeT): string {
  if (!iso) return "—";
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return "—";
  const minutes = Math.round((Date.now() - at) / 60000);
  if (minutes < 1) return t("homeJustNow");
  if (minutes < 60) return fillCopy(t("homeMinutesAgo"), { count: minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 24) return fillCopy(t("homeHoursAgo"), { count: hours });
  const days = Math.round(hours / 24);
  if (days < 7) return fillCopy(t("homeDaysAgo"), { count: days });
  return formatUserDate(new Date(at));
}

// ============================================================================
// Hero (the single onboarding/caught-up primary — used by the queue when
// there is no actionable work).
// ============================================================================

export function HeroNextAction({ action }: { action: HeroAction }) {
  const expansionCopy = useExpansionCopy();
  const t = useT();
  const caughtUp = action.kind === "caught_up";
  const bg = caughtUp
    ? "linear-gradient(145deg, rgba(5,150,105,0.08) 0%, rgba(14,116,144,0.05) 100%)"
    : action.tone === "warn"
      ? "#fffaf0"
      : action.tone === "action"
        ? "linear-gradient(145deg, rgba(79,70,229,0.07) 0%, rgba(109,40,217,0.04) 100%)"
        : HOME_COLORS.soft;
  const border = caughtUp
    ? "rgba(5,150,105,0.22)"
    : action.tone === "warn"
      ? "rgba(217,119,6,0.28)"
      : action.tone === "action"
        ? "rgba(79,70,229,0.22)"
        : HOME_COLORS.cardBorder;
  return (
    <div data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      data-hero-kind={action.kind}
      style={{ background: bg, border: `1px solid ${border}`, borderRadius: 14, padding: 20 }}
    >
      <div style={{ fontSize: 11, fontWeight: 750, letterSpacing: 0.6, color: caughtUp ? HOME_COLORS.okDeep : HOME_COLORS.slate, textTransform: "uppercase" }}>
        {expansionCopy.text(caughtUp ? t("homeAllClear") : t("homeNextStep"))}
      </div>
      <h1 style={{ margin: "8px 0 6px 0", fontSize: 20, fontWeight: 720, color: HOME_COLORS.ink }}>
        {action.title}
      </h1>
      <p style={{ margin: "0 0 14px 0", fontSize: 14, color: HOME_COLORS.slate, lineHeight: 1.5 }}>
        {action.detail}
      </p>
      <Link href={action.href} data-hero-href={action.href} style={primaryButtonStyle}>
        {action.ctaLabel}
      </Link>
    </div>
  );
}

// ============================================================================
// 1. OPERATIONAL QUEUE — REMOVED (Attention Architecture Phase 4C, 2026-08-22)
// ============================================================================
//
// `OperationalQueue`, `QueueRow` and `severityStyle` rendered the queue that
// `buildOperationalQueue()` produced from the caller's own notification feed.
// Home presented that as the WORKSPACE's operational state, so one person
// archiving a message lowered a shared number and two admins saw two
// different healths over identical work.
//
// The queue authority is gone (see home-view-model.ts), and these had zero
// remaining consumers — verified by search across apps/web before removal.
// Home now consumes `GET /v1/ops/summary` and LINKS to /operations; it does
// not render a second work surface, because a cockpit that is also a queue is
// how the two authorities grow back.

// ============================================================================
// Inline failed-delivery retry — the one real inline mutation flow today.
// POSTs to the communications retry endpoint; degrades to the delivery
// drawer on any error (e.g. permission) rather than dead-ending.
// ============================================================================

function RetryDeliveryButton({
  messageId,
  workspaceId,
  fallbackHref,
  onRetried,
}: {
  messageId: string;
  workspaceId: string | null;
  fallbackHref: string;
  onRetried?: () => void;
}) {
  const expansionCopy = useExpansionCopy();
  const t = useT();
  const [state, setState] = useState<"idle" | "pending" | "done" | "error">("idle");

  async function retry() {
    if (!workspaceId || state === "pending" || state === "done") return;
    setState("pending");
    try {
      await apiFetch(`/v1/communications/messages/${encodeURIComponent(messageId)}/retry`, {
        method: "POST",
        body: JSON.stringify({ teamId: workspaceId }),
      });
      setState("done");
      onRetried?.();
    } catch {
      setState("error");
    }
  }

  if (state === "done") {
    return <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-delivery-retry="done" style={{ ...chipStyle, background: "#dcfce7", color: "#166534" }}>{expansionCopy.text(t("homeRetryScheduled"))}</span>;
  }
  return (
    <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
      <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
        type="button"
        onClick={retry}
        disabled={state === "pending"}
        data-delivery-retry={state}
        style={{
          ...secondaryButtonStyle,
          cursor: state === "pending" ? "default" : "pointer",
          opacity: state === "pending" ? 0.6 : 1,
          borderColor: "#fca5a5",
          color: "#991b1b",
        }}
      >
        {expansionCopy.text(state === "pending" ? t("homeRetrying") : t("homeRetryDelivery"))}
      </button>
      {expansionCopy.text(state === "error" ? (
        <Link href={fallbackHref} style={{ ...listItemTimeStyle, color: "#6D28D9", fontWeight: 600 }} data-delivery-retry-fallback>
          {expansionCopy.text(t("homeOpenDelivery"))}
        </Link>
      ) : null)}
    </span>
  );
}

// ============================================================================
// 2. ACTIVE MATTERS — the work-centric matter portfolio.
// ============================================================================

export function ActiveMatters({
  rows,
  summary,
}: {
  rows: ActiveMatterRow[];
  summary: CaseHealthSummary;
}) {
  const expansionCopy = useExpansionCopy();
  const t = useT();
  const showBadges =
    summary.gapsCount > 0 ||
    summary.blockersCount > 0 ||
    summary.unlinkedCount > 0 ||
    summary.unreviewedCount > 0;
  return (
    <SectionCard title={expansionCopy.text(t("homeActiveMatters"))} testId="active-matters">
      {expansionCopy.text(showBadges ? (
        <div data-case-health-summary style={{ display: "flex", gap: 6, marginBottom: 10, flexWrap: "wrap" }}>
          {expansionCopy.text(summary.gapsCount > 0 ? (
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-case-gaps={summary.gapsCount} style={{ ...chipStyle, background: "#fef3c7", color: "#92400e" }}>
              {expansionCopy.text(fillCopy(t("homeWithGaps"), { count: summary.gapsCount }))}
            </span>
          ) : null)}
          {expansionCopy.text(summary.blockersCount > 0 ? (
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-case-blockers={summary.blockersCount} style={{ ...chipStyle, background: "#fee2e2", color: "#991b1b" }}>
              {expansionCopy.text(fillCopy(t("homeBlocked"), { count: summary.blockersCount }))}
            </span>
          ) : null)}
          {/* Ticket 3A — workspace-level record counters (hidden at 0). */}
          {expansionCopy.text(summary.unlinkedCount > 0 ? (
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-case-unlinked={summary.unlinkedCount} style={{ ...chipStyle, background: "rgba(79,70,229,0.08)", color: "#4338ca" }}>
              {expansionCopy.text(fillCopy(t(summary.unlinkedCount === 1 ? "homeUnlinkedOne" : "homeUnlinkedOther"), { count: summary.unlinkedCount }))}
            </span>
          ) : null)}
          {expansionCopy.text(summary.unreviewedCount > 0 ? (
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-case-unreviewed={summary.unreviewedCount} style={{ ...chipStyle, background: "#fef3c7", color: "#92400e" }}>
              {expansionCopy.text(fillCopy(t("homeNotReviewed"), { count: summary.unreviewedCount }))}
            </span>
          ) : null)}
        </div>
      ) : null)}
      {expansionCopy.text(rows.length === 0 ? (
        <div>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ margin: 0, fontSize: 13, color: "#475569", lineHeight: 1.6 }}>
            {expansionCopy.text(t("homeNoMatters"))}
          </p>
          <Link
            href="/cases"
            data-case-cta="create-case"
            style={{ ...secondaryButtonStyle, marginTop: 12, background: "var(--btn-primary-bg)", color: "var(--btn-primary-color)", border: "1px solid var(--btn-primary-border)" }}
          >
            {expansionCopy.text(t("homeCreateCase"))}
          </Link>
        </div>
      ) : (
        <ul style={listStyle}>
          {expansionCopy.text(rows.slice(0, HOME_PREVIEW_LIMIT).map((r) => {
            // Phase HOME-INTELLIGENCE — verdict chip: Action required /
            // Needs work / Healthy, plus a report-readiness chip from
            // /v1/reports caseIds.
            const verdictChip =
              r.verdict === "action_required"
                ? { label: t("homeVerdictActionRequired"), bg: "#fee2e2", fg: "#991b1b" }
                : r.verdict === "needs_work"
                  ? { label: t("homeVerdictNeedsWork"), bg: "#fef3c7", fg: "#92400e" }
                  : { label: t("homeVerdictHealthy"), bg: "#dcfce7", fg: "#166534" };
            return (
              <li key={r.caseId} data-matter-id={r.caseId} data-matter-verdict={r.verdict} data-matter-needs-work={String(r.needsWork)} style={listItemStyle}>
                <Link href={r.href} style={{ ...listItemLinkStyle, ...innerRowSurfaceStyle }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
                    <span style={listItemTitleStyle}>{r.caseName}</span>
                    <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={listItemTimeStyle}>{expansionCopy.text(formatRelative(r.lastActivityAtUtc, t))}</span>
                  </div>
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={listItemMetaStyle}>
                    <span style={{ ...chipStyle, background: verdictChip.bg, color: verdictChip.fg }}>
                      {verdictChip.label}
                    </span>
                    {expansionCopy.text(r.statusLabel !== "On track" ? (
                      <span style={{ ...chipStyle, background: "rgba(15,23,42,0.04)", color: HOME_COLORS.slate }}>
                        {r.statusLabel}
                      </span>
                    ) : null)}
                    {/* Phase HOME-DECISIONS — deliverable chain: records
                        with reports / packages / live verify pages. */}
                    {expansionCopy.text(r.evidenceCount > 0 ? (
                      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                        data-matter-chain
                        data-matter-verification-status={r.verificationStatus}
                        {...(r.hasReport ? { "data-matter-has-report": true } : {})}
                        style={{ ...chipStyle, background: HOME_TINTS.teal, color: HOME_COLORS.teal, fontVariantNumeric: "tabular-nums" }}
                        title={expansionCopy.text(fillCopy(t("homeChainTitle"), {
                          records: r.evidenceCount,
                          reports: r.reportsReadyCount,
                          without: Math.max(0, r.evidenceCount - r.reportsReadyCount),
                          packages: r.packagesReadyCount,
                          verifiable: r.verifyLiveCount,
                        }))}
                      >{expansionCopy.text("E ")}{r.evidenceCount}{expansionCopy.text(" · R ")}{r.reportsReadyCount}{expansionCopy.text(" · P ")}{r.packagesReadyCount}{expansionCopy.text(" · V ")}{r.verifyLiveCount}
                      </span>
                    ) : null)}
                    {expansionCopy.text(r.hasActiveLegalHold ? <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={chipStyle}>{expansionCopy.text(t("homeLegalHold"))}</span> : null)}
                    <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={listItemTimeStyle}>
                      {expansionCopy.text(fillCopy(t(r.evidenceCount === 1 ? "homeRecordCountOne" : "homeRecordCountOther"), { count: r.evidenceCount }))}
                    </span>
                  </span>
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                    style={{
                      marginTop: 8,
                      display: "inline-flex",
                      fontSize: 12,
                      fontWeight: 650,
                      color: HOME_COLORS.action,
                    }}
                  >
                    {expansionCopy.text(t("homeOpenMatter"))}
                  </span>
                </Link>
              </li>
            );
          }))}
          {expansionCopy.text(rows.length > HOME_PREVIEW_LIMIT ? (
            <li style={listItemStyle}>
              <Link
                href="/cases"
                data-matter-view-all={rows.length}
                style={{ display: "inline-block", marginTop: 4, fontSize: 12, fontWeight: 600, color: HOME_COLORS.action, textDecoration: "none" }}
              >
                {expansionCopy.text(fillCopy(t("homeViewAllCount"), { count: rows.length }))}
              </Link>
            </li>
          ) : null)}
        </ul>
      ))}
    </SectionCard>
  );
}

// ============================================================================
// 3. INTAKE PIPELINE — the collection lifecycle, not a link count.
// ============================================================================

// Phase HOME-POLISH — stage tiles are coloured ONLY by count: a positive
// "active/ok" stage reads success green, a positive "warn" stage reads amber,
// a positive "danger" stage reads restrained critical; every 0-count stage
// stays quiet neutral (a zero stage never looks active). Labels render in
// FULL (two lines allowed) inside a 3-column × 2-row grid — never clipped.
/** B2A-F-12 — each intake stage's fixed name, by stage key. */
const STAGE_LABEL_KEY: Record<string, TranslationKey> = {
  active: "homeStageActive",
  delivered: "homeStageDelivered",
  awaiting: "homeStageAwaiting",
  in_review: "homeStageInReview",
  needs_more: "homeStageNeedsMore",
  failed: "homeStageFailed",
};

/** `label` is the projection's (English) stage name — it keys the tone and
 *  the data-* hook; `display` is what the reader sees. */
function StageTile({ label, display, count, tone }: { label: string; display: string; count: number; tone: string }) {
  const active = count > 0;
  // "Active links" is the positive / live intake stage — when it has a live
  // count it must read in the SHARED enterprise success green (same token as
  // "verification pages live" / "Reports ready" / Live badges), not neutral.
  // Every other stage keeps its data-driven tone (amber for awaiting, quiet
  // neutral for delivered/pending/failed/zero — zeros never green).
  const effectiveTone = active && label === "Active links" ? "ok" : tone;
  const sem =
    !active
      ? { fg: HOME_SEMANTIC.neutral.numberInk, bg: HOME_SEMANTIC.neutral.softBg, border: HOME_SEMANTIC.neutral.border }
      : effectiveTone === "danger"
        ? { fg: HOME_SEMANTIC.critical.strong, bg: HOME_SEMANTIC.critical.softBg, border: HOME_SEMANTIC.critical.border }
        : effectiveTone === "warn"
          ? { fg: HOME_SEMANTIC.amber.strong, bg: HOME_SEMANTIC.amber.softBg, border: HOME_SEMANTIC.amber.border }
          : effectiveTone === "ok"
            ? { fg: HOME_SEMANTIC.success.strong, bg: HOME_SEMANTIC.success.softBg, border: HOME_SEMANTIC.success.border }
            : { fg: HOME_SEMANTIC.neutral.numberInk, bg: HOME_SEMANTIC.neutral.softBg, border: HOME_SEMANTIC.neutral.border };
  return (
    <div
      data-intake-stage={label}
      style={{
        minWidth: 0,
        padding: "8px 8px",
        borderRadius: 10,
        background: sem.bg,
        border: `1px solid ${sem.border}`,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "flex-start",
        gap: 2,
        textAlign: "center",
      }}
    >
      <div style={{ fontSize: 18, fontWeight: 700, color: sem.fg, lineHeight: 1, fontVariantNumeric: "tabular-nums" }}>{count}</div>
      <div style={{ fontSize: 10.5, color: active ? sem.fg : HOME_SEMANTIC.neutral.secondary, lineHeight: 1.25, wordBreak: "break-word" }}>{display}</div>
    </div>
  );
}

export function IntakePipelineCard({
  pipeline,
  workspaceId,
  onChanged,
  locked,
}: {
  pipeline: IntakePipeline;
  workspaceId: string | null;
  onChanged?: () => void;
  locked?: boolean;
}) {
  const expansionCopy = useExpansionCopy();
  const t = useT();
  if (locked) {
    return (
      <SectionCard title={expansionCopy.text(t("homeIntakeStatus"))} testId="intake-pipeline" fill>
        <div data-intake-locked>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ margin: 0, fontSize: 13, color: "#475569", lineHeight: 1.6 }}>
            {expansionCopy.text(t("homeIntakeLocked"))}
          </p>
          <Link
            href="/billing"
            data-intake-upgrade
            style={{ ...secondaryButtonStyle, marginTop: 12, background: "var(--btn-primary-bg)", color: "var(--btn-primary-color)", border: "1px solid var(--btn-primary-border)" }}
          >
            {expansionCopy.text(t("homeSeePlans"))}
          </Link>
        </div>
      </SectionCard>
    );
  }
  if (pipeline.empty) {
    return (
      <SectionCard title={expansionCopy.text(t("homeIntakeStatus"))} testId="intake-pipeline" fill>
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ margin: 0, fontSize: 13, color: "#475569", lineHeight: 1.6 }}>
          {expansionCopy.text(t("homeIntakeEmpty"))}
        </p>
        <Link
          href="/intake-links?new=1"
          data-collection-cta="create-intake-link"
          style={{ ...secondaryButtonStyle, marginTop: 12, background: "var(--btn-primary-bg)", color: "var(--btn-primary-color)", border: "1px solid var(--btn-primary-border)" }}
        >
          {expansionCopy.text(t("homeCreateIntakeLink"))}
        </Link>
      </SectionCard>
    );
  }
  return (
    <SectionCard title={expansionCopy.text(t("homeIntakeStatus"))} testId="intake-pipeline" fill>
      {/* Lifecycle visual — every count a real number. A 3-column × 2-row
          tile grid so every stage label stays FULLY readable (no clipping);
          colour is driven by count only (see StageTile). */}
      <div
        data-intake-stages
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
          gap: 6,
          marginBottom: 12,
        }}
      >
        {expansionCopy.text(pipeline.stages.map((st) => (
          <StageTile
            key={st.key}
            label={st.label}
            display={fixedLabel(t, STAGE_LABEL_KEY[st.key], st.label)}
            count={st.count}
            tone={st.tone}
          />
        )))}
      </div>
      {pipeline.links.length > 0 ? (
        <ul style={{ ...listStyle, marginTop: "auto" }}>
          {/* Five rows — see INTAKE_PREVIEW_LIMIT. The stage counts above
              still reflect the full pipeline. */}
          {pipeline.links.slice(0, INTAKE_PREVIEW_LIMIT).map((r) => {
            const failed = r.delivery?.failed === true;
            return (
              <li key={r.id} data-collection-id={r.id} style={{ ...listItemStyle, ...listItemLinkStyle, ...homeOpsRowStyle }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
                  <span style={{ ...listItemTitleStyle, minWidth: 0 }} title={r.label}>{r.label}</span>
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ ...listItemTimeStyle, whiteSpace: "nowrap", flexShrink: 0 }}>
                    {expansionCopy.text(r.maxUses != null
                      ? fillCopy(t("homeUsedOfMax"), { used: r.usedCount, max: r.maxUses })
                      : fillCopy(t("homeUsed"), { used: r.usedCount }))}
                    {/* Ticket 4 — expiresAtUtc was mapped but never
                        rendered; useful intake metadata. */}
                    {expansionCopy.text(r.expiresAtUtc ? (
                      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-link-expires={r.expiresAtUtc}>{expansionCopy.text(" · ")}{expansionCopy.text(fillCopy(t("homeExpires"), { when: formatRelativeFuture(r.expiresAtUtc, t) }))}</span>
                    ) : null)}
                  </span>
                </div>
                <div style={{ display: "flex", gap: 6, alignItems: "center", marginTop: 6, flexWrap: "wrap" }}>
                  {expansionCopy.text(r.delivery ? (
                    <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                      data-delivery-status={r.delivery.status}
                      style={
                        failed
                          ? { ...homeChipStyle, background: HOME_SEMANTIC.critical.softBg, color: HOME_SEMANTIC.critical.strong, border: `1px solid ${HOME_SEMANTIC.critical.border}` }
                          : r.delivery.statusLabel === "Delivered"
                            ? successBadgeStyle
                            : { ...homeChipStyle, background: HOME_SEMANTIC.info.softBg, color: HOME_SEMANTIC.info.strong, border: `1px solid ${HOME_SEMANTIC.info.border}` }
                      }
                    >
                      {r.delivery.channel}{expansionCopy.text(" · ")}{r.delivery.statusLabel}
                      {/* Ticket 4 — delivery.at was mapped but never
                          rendered; shows when the last attempt happened. */}
                      {expansionCopy.text(r.delivery.at ? ` · ${formatRelative(r.delivery.at, t)}` : "")}
                    </span>
                  ) : (
                    <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ ...homeChipStyle, background: HOME_SEMANTIC.neutral.softBg, color: HOME_SEMANTIC.neutral.secondary, border: `1px solid ${HOME_SEMANTIC.neutral.border}` }}>{expansionCopy.text(t("homeNotYetSent"))}</span>
                  ))}
                  {failed && r.delivery ? (
                    <RetryDeliveryButton
                      messageId={r.delivery.messageId}
                      workspaceId={workspaceId}
                      fallbackHref={r.href}
                      onRetried={onChanged}
                    />
                  ) : (
                    <OpsActionLink href={r.href} style={{ marginInlineStart: "auto" }}>
                      {expansionCopy.text(t("homeOpenLink"))}
                    </OpsActionLink>
                  )}
                </div>
              </li>
            );
          })}
          {expansionCopy.text(pipeline.links.length > INTAKE_PREVIEW_LIMIT ? (
            <li style={listItemStyle}>
              <OpsActionLink
                href="/intake-links"
                extraProps={{ "data-collection-view-all": pipeline.links.length }}
                style={{ display: "inline-block", marginTop: 4 }}
              >
                {expansionCopy.text(t("homeViewIntake"))}
              </OpsActionLink>
            </li>
          ) : null)}
        </ul>
      ) : null}
    </SectionCard>
  );
}

// ============================================================================
// 4. REPORT PRODUCTION — ready / pending / failed deliverable status.
// ============================================================================

// Phase HOME-POLISH — a summary tile coloured by count using the unified
// semantic system: a positive "ok" tile reads success green, a positive
// "warn" tile reads amber; a "danger"/zero tile stays restrained neutral so
// "0 Failed" never dominates the card in red.
function ProductionStat({ label, display, value, tone }: { label: string; display: string; value: number; tone?: "danger" | "warn" | "ok" }) {
  const active = value > 0;
  const sem =
    active && tone === "ok"
      ? { fg: HOME_SEMANTIC.success.strong, bg: HOME_SEMANTIC.success.softBg, border: HOME_SEMANTIC.success.border, num: HOME_SEMANTIC.success.strong }
      : active && tone === "warn"
        ? { fg: HOME_SEMANTIC.amber.strong, bg: HOME_SEMANTIC.amber.softBg, border: HOME_SEMANTIC.amber.border, num: HOME_SEMANTIC.amber.strong }
        : active && tone === "danger"
          ? { fg: HOME_SEMANTIC.critical.strong, bg: HOME_SEMANTIC.critical.softBg, border: HOME_SEMANTIC.critical.border, num: HOME_SEMANTIC.critical.strong }
          : { fg: HOME_SEMANTIC.neutral.secondary, bg: HOME_SEMANTIC.neutral.softBg, border: HOME_SEMANTIC.neutral.border, num: HOME_SEMANTIC.neutral.numberInk };
  return (
    <div
      data-report-stat={label}
      style={{
        flex: "1 1 0",
        minWidth: 0,
        padding: "8px 8px",
        borderRadius: 10,
        background: sem.bg,
        border: `1px solid ${sem.border}`,
        textAlign: "center",
      }}
    >
      <div style={{ fontSize: 18, fontWeight: 700, color: sem.num, fontVariantNumeric: "tabular-nums" }}>{value}</div>
      <div style={{ fontSize: 10.5, color: sem.fg, lineHeight: 1.2 }}>{display}</div>
    </div>
  );
}

export function ReportProductionCard({
  production,
  isFreePlan,
}: {
  production: ReportProduction;
  isFreePlan: boolean;
}) {
  const expansionCopy = useExpansionCopy();
  const t = useT();
  // FREE THREE-RECORD CONTRACT (owner decision 2026-10-14) — every FREE
  // record (up to three) gets its report automatically; nothing to upsell here.
  const emptyCopy = isFreePlan ? t("homeReportEmptyFree") : t("homeReportEmpty");
  const hasAny =
    production.reportsReady + production.packagesReady + production.reportsPending + production.packagesPending + production.reportsFailed + production.packagesFailed > 0 ||
    production.recent.length > 0;
  // Phase IA-home-findings — the generic "Open reports" header CTA was
  // removed: it only navigated to the bare /reports route, duplicating the
  // sidebar. Report actions remain available contextually (row/stat level)
  // and via the sidebar.
  return (
    <SectionCard title={expansionCopy.text(t("homeReportProduction"))} testId="report-production" fill>
      <div data-report-production-stats style={{ display: "flex", gap: 6, marginBottom: 10 }}>
        <ProductionStat label={expansionCopy.text("Reports ready")} display={t("homeReportsReady")} value={production.reportsReady} tone="ok" />
        <ProductionStat label={expansionCopy.text("Packages ready")} display={t("homePackagesReady")} value={production.packagesReady} tone="ok" />
        <ProductionStat label={expansionCopy.text("Pending")} display={t("homePending")} value={production.reportsPending + production.packagesPending} tone="warn" />
        <ProductionStat label={expansionCopy.text("Failed")} display={t("homeFailed")} value={production.reportsFailed + production.packagesFailed} tone="danger" />
      </div>
      {/* Phase HOME-INTELLIGENCE — deliverable issues that need the
          user (failures, package gaps). */}
      {expansionCopy.text(production.needsAction.length > 0 ? (
        <ul data-report-needs-action style={{ ...listStyle, marginBottom: 10, gap: 5 }}>
          {expansionCopy.text(production.needsAction.map((i) => {
            const c = toneColor(i.tone === "action" ? "neutral" : i.tone);
            return (
              <li key={i.key} data-report-issue={i.key} style={{ ...listItemStyle, display: "flex", alignItems: "center", gap: 8, padding: "7px 10px", borderRadius: 8, background: c.bg }}>
                <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ flex: 1, fontSize: 12.5, color: c.fg, fontWeight: 600 }}>
                  {i.count}{expansionCopy.text(" · ")}{i.label}
                </span>
                <Link href={i.href} style={{ fontSize: 12, fontWeight: 650, color: HOME_COLORS.action, textDecoration: "none" }}>
                  {i.actionLabel}{expansionCopy.text(" →")}</Link>
              </li>
            );
          }))}
        </ul>
      ) : null)}
      {!hasAny ? (
        <EmptyState>{emptyCopy}</EmptyState>
      ) : production.recent.length === 0 ? (
        <EmptyState>{expansionCopy.text(t("homeNoReportsYet"))}</EmptyState>
      ) : (
        <>
          {/* Phase HOME-DENSITY — cap to 3 preview items; the counts above
              already reflect the full totals. */}
          <ul style={{ ...listStyle, marginTop: "auto" }}>
            {production.recent.slice(0, HOME_PREVIEW_LIMIT).map((r) => {
              const hasTitle = Boolean(r.evidenceTitle && r.evidenceTitle !== r.evidenceId);
              const displayLabel = hasTitle ? (r.evidenceTitle as string) : middleTruncate(r.evidenceId);
              return (
                <li key={r.evidenceId} style={{ ...listItemStyle, padding: "8px 10px", borderRadius: 8, ...homeOpsRowStyle }} data-report-evidence-id={r.evidenceId}>
                  <Link
                    href={r.actions.open}
                    style={{ ...listItemTitleStyle, minWidth: 0, textDecoration: "none", fontFamily: hasTitle ? undefined : "ui-monospace, SFMono-Regular, Menlo, monospace" }}
                    title={r.evidenceId}
                    data-report-action="open"
                  >
                    {displayLabel}
                  </Link>
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={listItemMetaStyle}>
                    <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={infoTextStyle}>
                      {expansionCopy.text(r.version != null ? fillCopy(t("homeReportVersion"), { version: r.version }) : t("homeReport"))}
                    </span>
                    {expansionCopy.text(r.packageReady ? (
                      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={successTextStyle}>{expansionCopy.text(t("homePackageReady"))}</span>
                    ) : (
                      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ ...homeChipStyle, background: HOME_SEMANTIC.neutral.softBg, color: HOME_SEMANTIC.neutral.secondary, border: `1px solid ${HOME_SEMANTIC.neutral.border}` }}>
                        {expansionCopy.text(t("homeNoPackage"))}
                      </span>
                    ))}
                    <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={listItemTimeStyle}>{expansionCopy.text(formatRelative(r.generatedAtUtc, t))}</span>
                  </span>
                  <ReportRowActions row={r} />
                </li>
              );
            })}
          </ul>
          {expansionCopy.text(production.recent.length > HOME_PREVIEW_LIMIT ? (
            <OpsActionLink
              href="/reports"
              extraProps={{ "data-report-view-all": production.recent.length }}
              style={{ display: "inline-block", marginTop: 8 }}
            >
              {expansionCopy.text(t("homeOpenReports"))}
            </OpsActionLink>
          ) : null)}
        </>
      )}
    </SectionCard>
  );
}

/**
 * Phase HOME-PROOF — Download PDF/Package action row.
 *
 * The earlier implementation rendered the API URLs (e.g.
 * `/v1/evidence/:id/report/latest`) as plain <a href> targets, which
 * meant the browser navigated directly to the API host with no
 * Authorization header → 404. The Reports page solves this by calling
 * `apiFetch` and opening the returned presigned URL in a new tab; we
 * use the exact same flow here so Home and the Reports page share one
 * authoritative download path.
 */
function ReportRowActions({ row }: { row: import("./home-view-model").RecentReportRow }) {
  const expansionCopy = useExpansionCopy();
  const t = useT();
  const [busy, setBusy] = useState<"pdf" | "package" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  async function trigger(kind: "pdf" | "package", path: string) {
    if (busy) return;
    // F-P1-04 — the tab opens IN the click, before the await (artifact-window.ts).
    const pending = openPendingArtifactWindow();
    setBusy(kind);
    setError(null);
    try {
      const resp = (await apiFetch(path, { method: "GET" })) as
        | { url?: string; code?: string; message?: string }
        | null;
      if (resp?.url) {
        if (pending.assign(resp.url) === "blocked") setError(ARTIFACT_WINDOW_BLOCKED_MESSAGE);
      } else {
        pending.close();
        // RGA-04 — a 2xx with no URL carries a bounded code (e.g. pending).
        setError(
          describeArtifactDownloadFailure(kind === "pdf" ? "report" : "verificationPackage", {
            code: resp?.code,
            statusCode: resp?.code ? 202 : 503,
          }).message,
        );
      }
    } catch (e) {
      pending.close();
      // RGA-04 — the ONE shared download-failure vocabulary.
      setError(describeArtifactDownloadFailure(kind === "pdf" ? "report" : "verificationPackage", e).message);
    } finally {
      setBusy(null);
    }
  }

  const pdfPath = row.actions.reportPdfApiPath;
  const pkgPath = row.actions.packageZipApiPath;
  const hasOverflow = Boolean(pdfPath || pkgPath || row.actions.verify);

  // Phase HOME-DENSITY — one primary "Open" action stays inline; the
  // secondary download/verify actions collapse into a compact "⋯" overflow
  // menu so the row is no longer four side-by-side buttons. Every href,
  // onClick and data-testid is preserved, just relocated.
  /* The hover lives in `home.css` as `.home-menu-item`: an inline style
     cannot express `:hover`, so these items had no hover state at all — the
     pointer moved down a list of identical rows with nothing following it. */
  const overflowItemStyle: React.CSSProperties = {
    display: "block",
    width: "100%",
    textAlign: "start",
    padding: "8px 12px",
    border: "none",
    color: HOME_COLORS.ink,
    fontSize: 12.5,
    fontWeight: 600,
    textDecoration: "none",
    cursor: "pointer",
    whiteSpace: "nowrap",
  };

  return (
    <>
      <div style={{ display: "flex", gap: 8, marginTop: 8, alignItems: "center", flexWrap: "wrap" }} data-report-actions>
        {/* The row action reads as an action. It wore the neutral secondary
            label while every other "Open …" on this page is the product blue. */}
        <Link
          href={row.actions.open}
          style={{ ...secondaryButtonStyle, color: HOME_COLORS.action }}
          data-report-action="open-evidence"
        >
          {expansionCopy.text(t("homeOpen"))}
        </Link>
        {expansionCopy.text(hasOverflow ? (
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ position: "relative", display: "inline-flex" }}>
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              aria-label={expansionCopy.text(t("homeMoreActions"))}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((v) => !v)}
              onBlur={() => setTimeout(() => setMenuOpen(false), 120)}
              data-report-overflow-toggle={String(menuOpen)}
              style={{
                ...secondaryButtonStyle,
                padding: "5px 10px",
                lineHeight: 1,
                fontSize: 16,
                cursor: "pointer",
              }}
            >{expansionCopy.text("⋯")}</button>
            {expansionCopy.text(menuOpen ? (
              <div
                role="menu"
                data-report-overflow-menu
                style={{
                  position: "absolute",
                  top: "calc(100% + 4px)",
                  insetInlineEnd: 0,
                  zIndex: 20,
                  minWidth: 168,
                  padding: "4px 0",
                  background: "#fff",
                  border: "1px solid rgba(15,23,42,0.10)",
                  borderRadius: 10,
                  boxShadow: "0 12px 32px rgba(15,23,42,0.14)",
                  overflow: "hidden",
                }}
              >
                {expansionCopy.text(pdfPath ? (
                  <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                    type="button"
                    role="menuitem"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setMenuOpen(false);
                      void trigger("pdf", pdfPath);
                    }}
                    disabled={busy !== null}
                    className="home-menu-item"
                    style={{ ...overflowItemStyle, cursor: busy ? "wait" : "pointer" }}
                    data-report-action="download-pdf"
                  >
                    {expansionCopy.text(busy === "pdf" ? t("homeOpening") : t("homeDownloadPdf"))}
                  </button>
                ) : null)}
                {expansionCopy.text(pkgPath ? (
                  <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                    type="button"
                    role="menuitem"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setMenuOpen(false);
                      void trigger("package", pkgPath);
                    }}
                    disabled={busy !== null}
                    className="home-menu-item"
                    style={{ ...overflowItemStyle, cursor: busy ? "wait" : "pointer" }}
                    data-report-action="download-package"
                  >
                    {expansionCopy.text(busy === "package" ? t("homeOpening") : t("homeDownloadPackage"))}
                  </button>
                ) : null)}
                {expansionCopy.text(row.actions.verify ? (
                  <a data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                    href={row.actions.verify}
                    role="menuitem"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setMenuOpen(false)}
                    className="home-menu-item" style={overflowItemStyle}
                    data-report-action="manage-verify-links"
                  >
                    {expansionCopy.text(t("homeVerificationLinks"))}
                  </a>
                ) : null)}
              </div>
            ) : null)}
          </span>
        ) : null)}
      </div>
      {expansionCopy.text(error ? (
        <div data-report-action-error style={{ marginTop: 6, fontSize: 12, color: "#991b1b" }}>
          {error}
        </div>
      ) : null)}
    </>
  );
}

// ============================================================================
// 5. VERIFICATION HEALTH — can others verify my evidence?
// ============================================================================

// Phase HOME-POLISH — the "Not published" / "Suspended" tiles stay QUIET
// NEUTRAL: a zero (or non-live) value is never coloured green or loud red on
// this card; only the live count (rendered as the hero tile) earns success.
function VerifyStat({ label, display, value }: { label: string; display: string; value: number; tone?: "danger" | "ok" }) {
  return (
    <div
      data-verify-stat={label}
      style={{
        flex: "1 1 0",
        minWidth: 0,
        padding: "8px 8px",
        borderRadius: 10,
        background: HOME_SEMANTIC.neutral.softBg,
        border: `1px solid ${HOME_SEMANTIC.neutral.border}`,
        textAlign: "center",
      }}
    >
      <div style={{ fontSize: 18, fontWeight: 700, color: HOME_SEMANTIC.neutral.numberInk, fontVariantNumeric: "tabular-nums" }}>{value}</div>
      <div style={{ fontSize: 10.5, color: HOME_SEMANTIC.neutral.secondary, lineHeight: 1.2 }}>{display}</div>
    </div>
  );
}

export function VerificationHealthCard({ health }: { health: VerificationHealth }) {
  const expansionCopy = useExpansionCopy();
  const t = useT();
  const available = health.contentPreview + health.verificationOnly;
  const liveActive = available > 0;
  return (
    <SectionCard title={expansionCopy.text(t("homeVerificationPages"))} testId="verification-health" fill>
      {expansionCopy.text(health.empty ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-verify-empty style={{ margin: "0 0 10px 0", fontSize: 13, color: "#475569", lineHeight: 1.6 }}>
          {expansionCopy.text(t("homeVerifyEmpty"))}
        </p>
      ) : null)}
      {/* Available pages get the hero treatment in the UNIFIED success green
          (only when > 0; a zero count stays neutral, never green). Every
          finalized record has a page: the split is what they disclose. */}
      <div data-verify-stats style={{ display: "flex", gap: 8, alignItems: "stretch" }}>
        <div
          data-verify-stat="Available"
          style={{
            flex: "1.4 1 0",
            minWidth: 0,
            padding: "10px 12px",
            borderRadius: 12,
            background: liveActive ? HOME_SEMANTIC.success.softBg : HOME_SEMANTIC.neutral.softBg,
            border: `1px solid ${liveActive ? HOME_SEMANTIC.success.border : HOME_SEMANTIC.neutral.border}`,
          }}
        >
          <div style={{ fontSize: 26, fontWeight: 780, color: liveActive ? HOME_SEMANTIC.success.strong : HOME_SEMANTIC.neutral.numberInk, lineHeight: 1, fontVariantNumeric: "tabular-nums" }}>
            {available}
          </div>
          <div style={{ fontSize: 11, color: "#526071", marginTop: 4 }}>
            {expansionCopy.text(t(available === 1 ? "homePagesAvailableOne" : "homePagesAvailableOther"))}
          </div>
        </div>
        <VerifyStat label={expansionCopy.text("Content preview")} display={t("homeContentPreview")} value={health.contentPreview} />
        <VerifyStat label={expansionCopy.text("Verification only")} display={t("homeVerificationOnly")} value={health.verificationOnly} />
        <VerifyStat label={expansionCopy.text("Unavailable")} display={t("homeUnavailable")} value={health.unavailable} />
      </div>
      {expansionCopy.text(health.recentDisclosureChanges.length > 0 ? (
        <div data-verify-recent-disclosure-changes style={{ marginTop: 10 }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: HOME_COLORS.muted, textTransform: "uppercase", letterSpacing: 0.4, marginBottom: 4 }}>
            {expansionCopy.text(t("homeRecentlyChanged"))}
          </div>
          <ul style={{ ...listStyle, gap: 4 }}>
            {expansionCopy.text(health.recentDisclosureChanges.map((change) => (
              <li key={change.href + change.occurredAt} style={{ ...listItemStyle, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, padding: "6px 8px", borderRadius: 6, background: HOME_SEMANTIC.neutral.softBg }}>
                <Link href={change.href} style={{ ...listItemTitleStyle, minWidth: 0, textDecoration: "none", fontSize: 12.5 }} title={change.label}>
                  {change.label}
                </Link>
                <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ ...listItemTimeStyle, flexShrink: 0 }}>{expansionCopy.text(formatRelative(change.occurredAt, t))}</span>
              </li>
            )))}
          </ul>
        </div>
      ) : null)}
      {/* Phase HOME-DENSITY — cap to 3 verify rows; each row is a compact
          shortened id + status + "Open verify →" instead of a wall of raw
          UUIDs. The full list stays one click away via "View all". */}
      {health.verifiable.length > 0 ? (
        <div style={{ marginTop: "auto" }}>
          <ul style={{ ...listStyle, marginTop: 10, gap: 4 }}>
            {health.verifiable.slice(0, HOME_PREVIEW_LIMIT).map((v) => {
              const hasTitle = Boolean(v.title && v.title !== v.evidenceId);
              const displayLabel = hasTitle ? (v.title as string) : middleTruncate(v.evidenceId);
              return (
                <li
                  key={v.evidenceId}
                  data-verifiable-id={v.evidenceId}
                  style={{
                    ...listItemStyle,
                    padding: "6px 8px",
                    borderRadius: 8,
                    ...homeOpsRowStyle,
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 8,
                  }}
                >
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                    <span
                      style={{ ...listItemTitleStyle, minWidth: 0, fontFamily: hasTitle ? undefined : "ui-monospace, SFMono-Regular, Menlo, monospace" }}
                      title={v.evidenceId}
                    >
                      {displayLabel}
                    </span>
                    <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ ...successTextStyle, flexShrink: 0 }}>{expansionCopy.text(t("homeLive"))}</span>
                  </span>
                  <OpsActionLink href={v.verifyHref} extraProps={{ "data-verify-links": true }} style={{ flexShrink: 0 }}>
                    {expansionCopy.text(t("homeVerificationLinksLink"))}
                  </OpsActionLink>
                </li>
              );
            })}
          </ul>
          {expansionCopy.text(health.verifiable.length > HOME_PREVIEW_LIMIT ? (
            <OpsActionLink
              href="/evidence"
              extraProps={{ "data-verify-view-all": health.verifiable.length }}
              style={{ display: "inline-block", marginTop: 8 }}
            >
              {expansionCopy.text(t("homeViewAllLinks"))}
            </OpsActionLink>
          ) : null)}
        </div>
      ) : null}
    </SectionCard>
  );
}

// ============================================================================
// 6. WORKSPACE HEALTH — one work-state overview with verdicts.
// ============================================================================

const HEALTH_OVERALL: Record<
  "healthy" | "needs_attention" | "action_required" | "unknown",
  { labelKey: TranslationKey; tone: HomeTone }
> = {
  // OA-41 — the pipeline was not read; neither green nor amber.
  unknown: { labelKey: "homeVerdictUnknown", tone: "neutral" },
  healthy: { labelKey: "homeVerdictHealthy", tone: "ok" },
  needs_attention: { labelKey: "homeVerdictNeedsAttention", tone: "warn" },
  action_required: { labelKey: "homeVerdictActionRequired", tone: "danger" },
};

/** B2A-F-12 — each workspace-health metric's fixed name, by metric key. */
const HEALTH_METRIC_LABEL_KEY: Record<string, TranslationKey> = {
  complete: "homeHealthComplete",
  need_report: "homeHealthNeedReport",
  active_cases: "homeActiveMatters",
  submissions: "homeHealthSubmissions",
  reports_ready: "homeReportsReady",
  operational: "homeHealthOperational",
  integrity: "homeHealthIntegrity",
  storage: "homeHealthStorage",
};

/**
 * WORKSPACE HEALTH — a list of figures, not a board of tiles.
 *
 * Every metric used to sit in its own tinted, rounded cell in a two-column
 * grid: eight little cards, eight fills, eight borders, for eight numbers.
 * The tint carried the tone, so a healthy workspace was a patchwork of
 * green and grey boxes and nothing read as a list.
 *
 * The card is the container now and the metrics are its rows —
 * LABEL ....... VALUE — with the tone in the VALUE's colour, where a
 * number's meaning belongs. The one filled row left is the overall
 * verdict, which is a single statement about the whole card.
 *
 * Nothing about the metrics themselves changes: same source, same order,
 * same tones, same `data-health-metric` / `data-health-tone` contract.
 */
export function WorkspaceHealthCard({
  metrics,
  overall,
}: {
  metrics: WorkspaceHealthMetric[];
  overall: "healthy" | "needs_attention" | "action_required" | "unknown";
}) {
  const expansionCopy = useExpansionCopy();
  const t = useT();
  const verdict = HEALTH_OVERALL[overall];
  return (
    <SectionCard title={expansionCopy.text(t("homeWorkspaceHealth"))} testId="workspace-health" fill>
      <div
        className="home-verdict"
        data-health-overall={overall}
        data-tone={HEALTH_ROW_TONE[verdict.tone] ?? "warn"}
      >
        <span
          aria-hidden
          style={{ width: 9, height: 9, borderRadius: 999, background: "currentColor" }}
        />
        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(t(verdict.labelKey))}</span>
      </div>

      <div className="home-rows">
        {expansionCopy.text(metrics.map((m) => (
          <div
            key={m.key}
            className="home-row"
            data-health-metric={m.key}
            data-health-tone={m.tone}
            /* THE ROW carries the normalised tone too, so the LABEL can wear
               it. The value alone was coloured, which left "Records with
               delivery issues" in neutral grey beside a red 13 — the number
               looked alarming and the thing it was about did not, so the eye
               had to pair them up itself. */
            data-tone={HEALTH_ROW_TONE[m.tone] ?? "neutral"}
          >
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="home-row__label">{expansionCopy.text(fixedLabel(t, HEALTH_METRIC_LABEL_KEY[m.key], m.label))}</span>
            <span
              className="home-row__value"
              data-tone={HEALTH_ROW_TONE[m.tone] ?? "neutral"}
            >
              {m.value}
            </span>
          </div>
        )))}
      </div>
    </SectionCard>
  );
}

/**
 * The view-model's tone vocabulary, mapped to the three the stylesheet
 * paints. Anything unrecognised stays neutral dark rather than guessing a
 * colour for a state this file does not know.
 */
const HEALTH_ROW_TONE: Record<string, "ok" | "warn" | "bad" | "neutral"> = {
  ok: "ok",
  good: "ok",
  positive: "ok",
  warn: "warn",
  warning: "warn",
  pending: "warn",
  danger: "bad",
  critical: "bad",
  bad: "bad",
  neutral: "neutral",
  info: "neutral",
};

// ============================================================================
// 7. TRUST STATE — live integrity counts + zero scaffold.
// ============================================================================

type TrustTone = "ok" | "warn" | "danger" | "neutral";

/** One integrity signal. `segments` is the value said in parts, each with the
 *  tone that part actually means; `value` remains the same plain sentence for
 *  anything reading the row as text. */
type TrustRow = {
  key: string;
  label: string;
  value: string;
  segments?: Array<{ text: string; tone: TrustTone }>;
  tone: TrustTone;
};

/**
 * The OpenTimestamps trust row (2026-10-15).
 *
 * The dashboard's `ots.anchored` count is records whose stored proof NAMES a
 * Bitcoin block — an attestation recorded, not independently checked against
 * the Bitcoin main chain. It is therefore NOT a success: the segment is
 * neutral and worded "attestation(s) recorded", never "anchored" in green.
 * (This supersedes the 2026-09-04 "ANCHORED IS SUCCESS" decision: only an
 * independent Bitcoin-chain verification may be green, and this count does
 * not carry one.)
 *
 * `pending` keeps the attention tone (amber) — never danger: a proof waiting
 * on the calendars is healthy work in flight. "Not anchored yet" is neutral
 * for the same reason. Only `failed` is danger.
 */
export function otsTrustRow(
  trust: Pick<TrustState, "otsAnchored" | "otsPending" | "otsFailed" | "otsNone">,
  t: HomeT = englishHomeT,
): TrustRow {
  const recorded = fillCopy(t(trust.otsAnchored === 1 ? "homeTrustAttestationOne" : "homeTrustAttestationOther"), {
    count: trust.otsAnchored,
  });
  const segments: Array<{ text: string; tone: TrustTone }> = [
    { text: recorded, tone: "neutral" as const },
    ...(trust.otsPending ? [{ text: fillCopy(t("homeTrustPendingCount"), { count: trust.otsPending }), tone: "warn" as const }] : []),
    ...(trust.otsFailed ? [{ text: fillCopy(t("homeTrustFailedCount"), { count: trust.otsFailed }), tone: "danger" as const }] : []),
    ...(trust.otsNone ? [{ text: fillCopy(t("homeTrustNotAnchored"), { count: trust.otsNone }), tone: "neutral" as const }] : []),
  ];
  return {
    key: "ots",
    label: t("homeTrustOts"),
    // The same plain sentence, said in parts below.
    value: segments.map((seg) => seg.text).join(" · "),
    segments,
    tone: trust.otsFailed > 0 ? "danger" : trust.otsPending > 0 ? "warn" : "neutral",
  };
}

function trustRows(
  trust: TrustState,
  t: HomeT,
): TrustRow[] {
  /*
    EACH COUNT WEARS ITS OWN MEANING.

    The whole sentence took the row's worst tone, so "138 stamped · 34
    failed" rendered entirely red — the 138 successes were painted as
    failures, and the one number an operator needed to find was the same
    colour as the good news beside it.
  */
  // Ticket 3B — "not stamped" is a NEUTRAL bucket (no attempt yet),
  // appended only when > 0; it never changes the row tone.
  const tsaSegments: Array<{ text: string; tone: TrustTone }> = [
    { text: fillCopy(t("homeTrustStamped"), { count: trust.tsaStamped }), tone: "ok" as const },
    ...(trust.tsaPending ? [{ text: fillCopy(t("homeTrustPendingCount"), { count: trust.tsaPending }), tone: "warn" as const }] : []),
    ...(trust.tsaFailed ? [{ text: fillCopy(t("homeTrustFailedCount"), { count: trust.tsaFailed }), tone: "danger" as const }] : []),
    ...(trust.tsaNone ? [{ text: fillCopy(t("homeTrustNotStamped"), { count: trust.tsaNone }), tone: "danger" as const }] : []),
  ];
  const rows: TrustRow[] = [
    {
      key: "tsa",
      // Phase HOME-COPY — "Trusted timestamps" implied a legal trust
      // claim PROOVRA does not assert. The plain description of what
      // TSA actually does (a third-party time-stamp on the file hash)
      // is safer and clearer for a non-technical reader.
      label: t("homeTrustTsa"),
      value: tsaSegments.map((seg) => seg.text).join(" · "),
      segments: tsaSegments,
      tone: trust.tsaFailed > 0 ? "danger" : trust.tsaPending > 0 ? "warn" : trust.empty ? "neutral" : "ok",
    },
    otsTrustRow(trust, t),
    {
      key: "signed",
      label: t("homeTrustSigned"),
      value: fillCopy(t("homeTrustSignedOf"), { signed: trust.signed, total: trust.totalEvidence }),
      tone: "neutral",
    },
    {
      key: "verify",
      label: t("homeTrustVerify"),
      value: fillCopy(t("homeTrustVerifyValue"), {
        total: trust.verifyContentPreview + trust.verifyVerificationOnly,
        preview: trust.verifyContentPreview,
        only: trust.verifyVerificationOnly,
      }),
      tone: "neutral",
    },
  ];
  if (trust.verifyUnavailable > 0) {
    rows.push({ key: "verify-unavailable", label: t("homeTrustVerifyUnavailable"), value: `${trust.verifyUnavailable}`, tone: "danger" });
  }
  if (trust.needingAttention > 0) {
    rows.push({ key: "attention", label: t("homeTrustAttention"), value: `${trust.needingAttention}`, tone: "danger" });
  }
  return rows;
}

// Phase HOME-POLISH — trust-row surface + text resolved through the UNIFIED
// semantic system (ok→success, warn→amber, danger→critical, else neutral).
function trustToneStyle(tone: "ok" | "warn" | "danger" | "neutral"): { bg: string; border: string; value: string } {
  if (tone === "danger") return { bg: HOME_SEMANTIC.critical.softBg, border: HOME_SEMANTIC.critical.border, value: HOME_SEMANTIC.critical.strong };
  if (tone === "warn") return { bg: HOME_SEMANTIC.amber.softBg, border: HOME_SEMANTIC.amber.border, value: HOME_SEMANTIC.amber.strong };
  if (tone === "ok") return { bg: HOME_SEMANTIC.success.softBg, border: HOME_SEMANTIC.success.border, value: HOME_SEMANTIC.success.strong };
  return { bg: HOME_SEMANTIC.neutral.softBg, border: HOME_SEMANTIC.neutral.border, value: HOME_SEMANTIC.neutral.numberInk };
}

export function TrustStateCard({ trust }: { trust: TrustState }) {
  const expansionCopy = useExpansionCopy();
  const t = useT();
  const rows = trustRows(trust, t);
  return (
    <SectionCard title={expansionCopy.text(t("homeVerificationSummary"))} testId="trust-state" fill>
      {expansionCopy.text(trust.empty ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-trust-empty style={{ margin: "0 0 10px 0", fontSize: 13, color: "#475569", lineHeight: 1.6 }}>
          {expansionCopy.text(t("homeTrustEmpty"))}
        </p>
      ) : null)}
      {/*
        A TABLE OF ROWS, and the colour is in the VALUE.

        Every row carried a full tinted fill and a matching border, so a
        workspace with two imperfect signals showed two wide pink slabs and
        the card read as an alert rather than a summary. The tone now lives
        where the meaning is — "34 failed" is red, the row is not — and the
        rows are separated by a hairline instead of by five backgrounds.
      */}
      <ul className="home-rows" style={{ ...listStyle, gap: 0 }}>
        {rows.map((r) => {
          const ts = trustToneStyle(r.tone);
          return (
            <li
              key={r.key}
              className="home-row"
              data-trust-key={r.key}
              /*
                MULTI-SEGMENT ROWS ARE THE ONES THAT BREAK ON A PHONE (§15).

                A row whose value is a single figure — "172 of 176" — fits
                beside its label at any width. A row whose value is three
                segments does not: `.home-row__value` is `nowrap`, so on a
                360px screen the value refused to shrink and the label was
                squeezed into a sliver that wrapped one word per line.

                The flag is on the ROW rather than resolved in CSS because
                only the component knows which rows have segments. CSS then
                stacks exactly those, and only on a phone.
              */
              data-trust-multi={r.segments ? "true" : "false"}
              style={listItemStyle}
            >
              <span className="home-row__label">{r.label}</span>
              <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="home-row__value" style={{ color: ts.value }}>
                {expansionCopy.text(r.segments
                  ? r.segments.map((seg, i) => (
                      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} key={seg.text}>
                        {expansionCopy.text(i > 0 ? (
                          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ color: HOME_SEMANTIC.neutral.secondary }}>{expansionCopy.text(" · ")}</span>
                        ) : null)}
                        <span
                          data-trust-segment={seg.tone}
                          style={{ color: trustToneStyle(seg.tone).value }}
                        >
                          {seg.text}
                        </span>
                      </span>
                    ))
                  : r.value)}
              </span>
            </li>
          );
        })}
      </ul>
      {expansionCopy.text(trust.empty ? (
        <Link
          href="/capture"
          data-trust-cta="capture-first"
          style={{ ...secondaryButtonStyle, marginTop: 12, background: "var(--btn-primary-bg)", color: "var(--btn-primary-color)", border: "1px solid var(--btn-primary-border)" }}
        >
          {expansionCopy.text(t("homeCaptureFirstEvidence"))}
        </Link>
      ) : null)}
      {/* The legal boundary, in the quiet cool strip it belongs in — the
          wording is untouched and is never dressed up as a finding. */}
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="home-note" style={{ marginTop: "auto" }}>
        {expansionCopy.text(t("homeTrustBoundary"))}
      </p>
    </SectionCard>
  );
}

// ============================================================================
// 8. RECENT ACTIVITY — grouped by Today / Yesterday / Earlier.
// ============================================================================

/**
 * A GLYPH PER EVENT KIND.
 *
 * Every row wore the same 9px dot, so "a report was generated", "a record was
 * captured" and "a legal hold was placed" were the same mark in six colours —
 * and colour alone is not a thing to say a lifecycle event with.
 *
 * Same idiom as the rest of Home: inline stroke paths on a 24-grid, not an icon
 * package. Keyed by KIND, so an event type always draws the same glyph, and an
 * unrecognised kind falls back to the neutral dot rather than borrowing a
 * meaning it has not earned.
 */
const ACTIVITY_GLYPH: Record<string, string> = {
  // A record — a document with a corner fold.
  evidence_finalized: "M7 3h7l5 5v13H7zM14 3v5h5",
  // A report — a document with a tick.
  report_generated: "M6 3h9l4 4v14H6zM14 3v5h5M9.5 13.5l2 2 3.5-3.5",
  // A package — a closed box.
  package_generated: "M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9",
  // A verification page's disclosure changed — a globe.
  verification_disclosure_changed:
    "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c2.5 2.6 2.5 15.4 0 18M12 3c-2.5 2.6-2.5 15.4 0 18",
  // A request back to a contributor — an outbound arrow.
  request_more_sent: "M4 12h13M13 7l5 5-5 5M20 4v16",
  // A lifecycle move — arrows in a cycle.
  lifecycle_transition: "M4 9a8 8 0 0 1 13.6-4M20 15a8 8 0 0 1-13.6 4M4 5v4h4M20 19v-4h-4",
  // A destruction review — a bin.
  destruction_review: "M3 6h18M8 6V4h8v2M6 6v14h12V6M10 11v6M14 11v6",
  // A hold — a padlock, closed and then open.
  hold_placed: "M6 11h12v9H6zM9 11V7.5a3 3 0 0 1 6 0V11",
  hold_released: "M6 11h12v9H6zM9 11V7.5a3 3 0 0 1 5.6-1.5",
  // An escalation — a chevron up.
  escalation_opened: "M12 20V5M6 11l6-6 6 6",
  // An incident — a warning triangle.
  incident_opened: "M10.3 3.9 1.8 18a1 1 0 0 0 .9 1.5h18.6a1 1 0 0 0 .9-1.5L13.7 3.9a1 1 0 0 0-1.7 0ZM12 9v4M12 17h.01",
  // An intake link — a chain.
  intake_link_created: "M10 13a5 5 0 0 0 7 0l2-2a5 5 0 0 0-7-7l-1 1M14 11a5 5 0 0 0-7 0l-2 2a5 5 0 0 0 7 7l1-1",
  // A delivery that arrived — an envelope with a tick.
  intake_delivered: "M4 6h16v12H4zM4 7l8 6 8-6M14.5 16.5l2 2 4-4",
  // A delivery that did not — an envelope with a cross.
  intake_failed: "M4 6h16v12H4zM4 7l8 6 8-6M15 15l5 5M20 15l-5 5",
  // A submission — an inbound tray.
  submission_received: "M4 13h5l1.5 2.5h3L15 13h5v6H4zM12 3v8M8.5 7.5 12 11l3.5-3.5",
};

function activityGlyph(kind: string): string | null {
  return ACTIVITY_GLYPH[kind] ?? null;
}

function activityDot(kind: string): string {
  const map: Record<string, string> = {
    evidence_finalized: "#6D28D9",
    report_generated: "#16a34a",
    package_generated: "#0d9488",
    verification_disclosure_changed: "#0e7490",
    request_more_sent: "#b45309",
    lifecycle_transition: "#0891b2",
    destruction_review: "#b45309",
    hold_placed: "#9333ea",
    hold_released: "#7c3aed",
    escalation_opened: "#d97706",
    incident_opened: "#dc2626",
    intake_link_created: "#0891b2",
    intake_delivered: "#16a34a",
    intake_failed: "#dc2626",
    submission_received: "#7c3aed",
  };
  return map[kind] ?? "#475569";
}

/** B2A-F-12 — the activity groups' fixed names, by group key. */
const ACTIVITY_GROUP_LABEL_KEY: Record<string, TranslationKey> = {
  today: "homeToday",
  yesterday: "homeYesterday",
  earlier: "homeEarlier",
};

export function ActivityFeed({ groups }: { groups: ActivityGroup[] }) {
  const expansionCopy = useExpansionCopy();
  const t = useT();
  if (groups.length === 0) {
    return (
      <SectionCard title={expansionCopy.text(t("homeRecentActivity"))} testId="activity">
        <EmptyState>{expansionCopy.text(t("homeActivityFeedEmpty"))}</EmptyState>
      </SectionCard>
    );
  }
  return (
    <SectionCard
      title={expansionCopy.text(t("homeRecentActivity"))}
      subtitle={t("homeActivityFeedSub")}
      testId="activity"
    >
      {/*
        EVERY ROW SAID THE SAME THING IN THE SAME COLOUR.

        The feed was a 2px rail with an identical 9px dot on each row, so a
        report generated, an evidence capture and an intake submission were
        visually indistinguishable, and the label was clipped to one line with
        an ellipsis.

        The marker is now the event's own GLYPH in the event's own colour —
        both keyed by kind, so the mapping is deterministic and a row cannot
        change meaning between renders. The circle is an outline, not a filled
        badge: fifteen filled discs down a card is a column of buttons.
      */}
      {expansionCopy.text(groups.map((g) => (
        <div key={g.key} className="home-act__group" data-activity-group={g.key}>
          <div className="home-act__label">{expansionCopy.text(fixedLabel(t, ACTIVITY_GROUP_LABEL_KEY[g.key], g.label))}</div>
          <ul style={{ ...listStyle, gap: 0 }}>
            {expansionCopy.text(g.events.map((e) => {
              const tone = activityDot(e.kind);
              const glyph = activityGlyph(e.kind);
              // The projection already writes "<event> — <record>"; splitting on
              // that separator is reading its own format, not parsing prose.
              const split = e.label.split(" — ");
              const prefix = split.length > 1 ? `${split[0]} — ` : null;
              const name = split.length > 1 ? split.slice(1).join(" — ") : e.label;
              return (
                <li key={e.id} className="home-act__row" data-activity-kind={e.kind} style={listItemStyle}>
                  <Link
                    href={e.href}
                    style={{ display: "contents", textDecoration: "none", color: "inherit" }}
                  >
                    <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                      className="home-act__icon"
                      aria-hidden
                      style={{ color: tone }}
                      data-activity-glyph={glyph ? e.kind : "dot"}
                    >
                      {expansionCopy.text(glyph ? (
                        <svg
                          width="15"
                          height="15"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.7"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <path d={glyph} />
                        </svg>
                      ) : (
                        <span
                          style={{
                            width: 7,
                            height: 7,
                            borderRadius: 999,
                            background: "currentColor",
                          }}
                        />
                      ))}
                    </span>
                    <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="home-act__text">
                      {/* "Evidence reported — <file>". The prefix is the event
                          type and stays quiet; the record's name is the thing
                          the reader is scanning for, so it takes the ink. */}
                      {expansionCopy.text(prefix ? (
                        <>
                          <span className="home-act__kind">{prefix}</span>
                          <span className="home-act__name">{name}</span>
                        </>
                      ) : (
                        e.label
                      ))}
                      {/* Phase HOME-INTELLIGENCE — collapsed repeats. */}
                      {expansionCopy.text(e.repeatCount && e.repeatCount > 1 ? (
                        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="home-act__count" data-activity-repeat={e.repeatCount}>{expansionCopy.text("×")}{e.repeatCount}
                        </span>
                      ) : null)}
                    </span>
                    <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="home-act__time">{expansionCopy.text(formatRelative(e.occurredAt, t))}</span>
                  </Link>
                </li>
              );
            }))}
          </ul>
        </div>
      )))}
    </SectionCard>
  );
}

// ============================================================================
// 9. STORAGE — usage + honest capacity forecast.
// ============================================================================

export function StorageUsageCard({ usage }: { usage: StorageUsage | null }) {
  const expansionCopy = useExpansionCopy();
  const t = useT();
  return (
    <SectionCard title={expansionCopy.text(t("homeStorage"))} testId="storage-usage">
      {expansionCopy.text(!usage ? (
        <EmptyState>{expansionCopy.text(t("homeStorageEmpty"))}</EmptyState>
      ) : (
        // Phase HOME-POLISH (#10/#11) — this card now sits in a FULL-WIDTH
        // row, so its content is distributed horizontally instead of hugging
        // the left edge: LEFT = usage figure + percentage; CENTER = a long
        // progress bar; RIGHT = capacity forecast + "Manage plan" action.
        // Collapses to a stacked column on narrow viewports. Real values only.
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            gap: 24,
          }}
        >
          {/* LEFT — headline usage + percentage. */}
          <div style={{ flex: "0 0 auto", minWidth: 160 }}>
            <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
              <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ fontSize: 24, fontWeight: 700, color: "#0f172a", fontVariantNumeric: "tabular-nums" }}>{expansionCopy.text(usage.usedLabel ?? "—")}</span>
              <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ fontSize: 13, color: "#5d6d71" }}>{expansionCopy.text(fillCopy(t("homeStorageOf"), { limit: usage.limitLabel ?? "—" }))}</span>
            </div>
            {expansionCopy.text(usage.usagePercent != null ? (
              <div style={{ marginTop: 4, fontSize: 12.5, fontWeight: 600, color: "#64748b", fontVariantNumeric: "tabular-nums" }}>
                {expansionCopy.text(fillCopy(t("homeStoragePercentUsed"), { percent: usage.usagePercent }))}
              </div>
            ) : null)}
          </div>

          {/* CENTER — long usage progress bar, grows to fill the wide card. */}
          <div style={{ flex: "1 1 260px", minWidth: 200 }}>
            <div
              data-storage-bar
              data-storage-near-limit={String(usage.nearLimit)}
              data-storage-limit-reached={String(usage.limitReached)}
              style={{ width: "100%", height: 10, borderRadius: 5, background: ANALYTICS_PALETTE.storageTrack, overflow: "hidden" }}
            >
              <div
                style={{
                  width: `${Math.min(100, Math.max(0, usage.usagePercent ?? 0))}%`,
                  height: "100%",
                  background: usage.limitReached
                    ? HOME_SEMANTIC.critical.strong
                    : usage.nearLimit
                      ? HOME_SEMANTIC.amber.strong
                      : ANALYTICS_PALETTE.storageBar,
                  borderRadius: 5,
                  transition: "width 200ms ease",
                }}
              />
            </div>
          </div>

          {/* RIGHT — capacity forecast / limit status + the manage action. */}
          <div style={{ flex: "1 1 200px", minWidth: 180 }}>
            {expansionCopy.text(usage.forecastRecords != null && !usage.limitReached ? (
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-storage-forecast={usage.forecastRecords} style={{ margin: 0, fontSize: 12.5, color: "#5d6d71", lineHeight: 1.5 }}>
                {expansionCopy.text(fillCopy(t(usage.forecastRecords === 1 ? "homeStorageForecastOne" : "homeStorageForecastOther"), {
                  count: usage.forecastRecords.toLocaleString(),
                }))}
              </p>
            ) : null)}
            {expansionCopy.text(usage.nearLimit || usage.limitReached ? (
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ margin: usage.forecastRecords != null && !usage.limitReached ? "8px 0 0 0" : 0, fontSize: 13, color: usage.limitReached ? HOME_SEMANTIC.critical.strong : "#9a3412", lineHeight: 1.5 }}>
                {expansionCopy.text(usage.limitReached ? t("homeStorageLimitReached") : t("homeStorageApproaching"))}{expansionCopy.text(" ")}
                <Link href={usage.upgradeHref} data-storage-upgrade style={{ color: usage.limitReached ? HOME_SEMANTIC.critical.strong : "#9a3412", fontWeight: 600 }}>
                  {expansionCopy.text(t("homeManagePlan"))}
                </Link>
              </p>
            ) : (
              <div style={{ marginTop: usage.forecastRecords != null ? 8 : 0 }}>
                <Link href={usage.upgradeHref} data-storage-upgrade style={{ ...homeSecondaryButtonStyle }}>
                  {expansionCopy.text(t("homeViewStorage"))}
                </Link>
              </div>
            ))}
          </div>
        </div>
      ))}
    </SectionCard>
  );
}

// ============================================================================
// 10. TEAM WORK (collaboration plans with members — T-109) — work-centric, not a roster.
// ============================================================================

export function TeamWorkCard({ team }: { team: TeamWork | null }) {
  const expansionCopy = useExpansionCopy();
  const t = useT();
  if (!team) return null;
  return (
    // Ticket 4 — manageHref was computed but never rendered; it now
    // drives the card CTA (the /teams landing is a verified-working
    // self-serve surface).
    <SectionCard
      title={expansionCopy.text(t("homeTeamWork"))}
      testId="team-work"
      cta={{ label: t("homeManageTeam"), href: team.manageHref }}
    >
      <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 8 }}>
        <Stat label={expansionCopy.text(t("homeAwaitingReview"))} value={team.submissionsAwaitingReview} />
        <Stat label={expansionCopy.text(t("homeReportsToday"))} value={team.reportsToday} />
        <Stat label={expansionCopy.text(t("homeMembers"))} value={team.members} />
        {expansionCopy.text(team.pendingInvites !== null ? (
          <Stat label={expansionCopy.text(t("homePendingInvites"))} value={team.pendingInvites} />
        ) : null)}
      </div>
    </SectionCard>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div style={{ padding: 8, borderRadius: 8, background: "#f8fafc", textAlign: "center" }}>
      <div style={{ fontSize: 20, fontWeight: 700, color: "#0f172a" }}>{value}</div>
      <div style={{ fontSize: 11, color: "#5d6d71" }}>{label}</div>
    </div>
  );
}

// ============================================================================
// 11. GETTING STARTED — only for truly new users (auto-collapses).
// ============================================================================

export function GettingStartedChecklist({
  steps,
  complete,
}: {
  steps: ChecklistStep[];
  complete: boolean;
}) {
  const expansionCopy = useExpansionCopy();
  const t = useT();
  const visible = steps.filter((s) => s.visible);
  if (visible.length === 0) return null;
  if (complete) return null;

  /*
   * TWO FIRST STEPS, NOT FOUR TICK-BOXES.
   *
   * The card listed all four milestones — capture, case, report, share — each
   * behind an empty checkbox. On an empty workspace that is three problems at
   * once. It read as a passive progress tracker rather than as somewhere to
   * start; the rows looked like state, not like controls, so nothing on it
   * invited a click; and two of the four could not be done yet. "Generate
   * report" needs a record to report on, and "Share verification" pointed at
   * `/evidence`, which on an empty account is the empty list the reader just
   * came from.
   *
   * What is left is the two things a new workspace can actually do, as the
   * product's own buttons. The hrefs still come from the projection rather than
   * being typed here, so the card cannot drift from the checklist it is built
   * from. The other two steps stay in the projection — they still describe the
   * onboarding arc, and `showGettingStarted` retires this card the moment any
   * of them happens.
   */
  const capture = visible.find((s) => s.key === "capture_first");
  const createCase = visible.find((s) => s.key === "create_first_case");

  return (
    <SectionCard title={expansionCopy.text(t("homeStartFirstWorkflow"))} testId="getting-started">
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="home-onboard__lead">
        {expansionCopy.text(createCase ? t("homeOnboardLeadWithCase") : t("homeOnboardLead"))}
      </p>
      <div className="home-onboard__actions">
        {expansionCopy.text(capture ? (
          <Link
            href={capture.href}
            className="app-primary-action"
            data-checklist-step={capture.key}
            data-onboard-action="capture"
          >
            {capture.label}
          </Link>
        ) : null)}
        {expansionCopy.text(createCase ? (
          <Link
            href={createCase.href}
            className="app-secondary-action"
            data-checklist-step={createCase.key}
            data-onboard-action="case"
          >
            {createCase.label}
          </Link>
        ) : null)}
      </div>
    </SectionCard>
  );
}

// ============================================================================
// Loading skeleton
// ============================================================================

export function HomeSkeleton() {
  return (
    <div data-self-serve-home-skeleton aria-busy style={{ display: "grid", gap: 14 }}>
      <div style={{ ...skeletonRowStyle, height: 120 }} />
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
        <div style={skeletonRowStyle} />
        <div style={skeletonRowStyle} />
      </div>
    </div>
  );
}

// ============================================================================
// Styles
// ============================================================================

// Phase HOME-POLISH — every SectionCard now uses the shared premium
// card vocabulary from home-theme.ts (glassy white, soft depth).
// PHASE 4C (2026-08-22) — the `cardStyle` alias is gone. The comment below
// still describes it because it explains why `outerCardStyle` is the
// translucent one; the near-solid surface it names backed the Action-needed
// queue module, which no longer exists.
// Phase HOME-POLISH (#2/#12) — the shared SectionCard OUTER surface is the
// translucent glass module (~0.48 white + blur) so large modules integrate
// with the branded page background instead of stacking "white card inside
// white card". Inner rows/tiles keep their stronger ~0.72 surfaces for
// readability; the near-solid `cardStyle` still backs the distinct
// Action-needed queue module (not a SectionCard).
const outerCardStyle: React.CSSProperties = homeOuterCardStyle;
const cardHeaderStyle: React.CSSProperties = homeCardHeaderStyle;
const cardTitleStyle: React.CSSProperties = homeCardTitleStyle;
/* One quiet line under a card title — what the card covers, not what it is. */
const cardSubtitleStyle: React.CSSProperties = {
  margin: "3px 0 0",
  fontSize: 12.5,
  color: HOME_COLORS.slate,
  lineHeight: 1.45,
};
const cardCtaStyle: React.CSSProperties = homeCardCtaStyle;
const cardBodyStyle: React.CSSProperties = { margin: 0 };

const listStyle: React.CSSProperties = { listStyle: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: 6 };
const listItemStyle: React.CSSProperties = { padding: 0 };
const listItemLinkStyle: React.CSSProperties = { display: "block", padding: "8px 10px", borderRadius: 8, background: "rgba(15, 23, 42, 0.02)", textDecoration: "none", color: "inherit" };
/* The primary ink, read from the token rather than repeated as a literal.
   This is the name of a matter or an intake link — a record title, which is
   the one thing on the row that must not take a status colour. */
const listItemTitleStyle: React.CSSProperties = { display: "block", fontSize: 13, fontWeight: 600, color: HOME_COLORS.ink, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" };
const listItemMetaStyle: React.CSSProperties = { display: "flex", gap: 6, alignItems: "center", marginTop: 4, flexWrap: "wrap" };
const listItemTimeStyle: React.CSSProperties = { fontSize: 11, color: "#94a3b8" };
const chipStyle: React.CSSProperties = { display: "inline-block", padding: "2px 8px", borderRadius: 999, background: "rgba(124, 58, 237, 0.08)", color: "#4338ca", fontSize: 11, fontWeight: 600 };

const primaryButtonStyle: React.CSSProperties = {
  display: "inline-block",
  padding: "10px 18px",
  borderRadius: 10,
  background: `linear-gradient(135deg, ${HOME_COLORS.wineDeep} 0%, ${HOME_COLORS.wine} 100%)`,
  color: "white",
  fontWeight: 650,
  fontSize: 14,
  textDecoration: "none",
  boxShadow: "0 2px 8px rgba(122, 22, 56, 0.25)",
};
const secondaryButtonStyle: React.CSSProperties = { display: "inline-block", padding: "5px 11px", borderRadius: 8, background: "white", border: "1px solid rgba(15,23,42,0.14)", color: HOME_COLORS.ink, fontWeight: 600, fontSize: 12, textDecoration: "none", boxShadow: "0 1px 2px rgba(15,23,42,0.04)" };

const skeletonRowStyle: React.CSSProperties = { height: 180, borderRadius: 12, background: "linear-gradient(90deg, #f1f5f9 0%, #e2e8f0 50%, #f1f5f9 100%)" };
