/**
 * PROOVRA Home — premium dashboard surfaces (Phase HOME-KPI, polished
 * in Phase HOME-POLISH).
 *
 * Top KPI row, evidence-activity chart, recent-evidence list and the
 * evidence-type distribution. Pure presentation over the view-model:
 * every number on these cards is real backend data; sampled series are
 * labelled as samples. SVG/CSS only — no chart library.
 *
 * Visual system: home-theme.ts — pearl surface, glassy cards, icon
 * blocks, wine/indigo/teal accents. Legal-grade, not consumer-toy.
 */

"use client";
import { homeExecutiveCopy } from "../../lib/home-executive-copy";
import { useExpansionCopy } from "../../lib/expansion-copy/use-expansion-copy";

import Link from "next/link";
import { useEffect, useState } from "react";

import { fillOperationsCopy, operationsCopyFor } from "@proovra/shared";
import { fillCopy } from "@proovra/shared/i18n";

import { useOptionalLocale, useT, type TranslationKey } from "../../app/providers";
import { formatOpsNumber } from "../../app/(app)/operations/_lib/format";
import { formatUserDate } from "../../lib/date";
import { directionFor } from "../../lib/i18n";
import { usePlatformContext } from "../../lib/platform-context";

import type {
  EvidenceActivityRangeId,
  EvidenceActivitySeries,
  EvidenceTypeDistribution,
  ExecutiveSummary,
  HeroAction,
  HomeKpi,
  HomeViewModel,
  RichRecentEvidenceRow,
  WorkspacePriority,
} from "./home-view-model";
import { AppListbox } from "../app-primitives/AppListbox";
import { ACTIVITY_RANGES } from "./home-view-model";
import { AnnotatedDonut, DonutReadout } from "./AnnotatedDonut";
import { operationsRowText } from "./operations-condition-map";
import { fixedLabel } from "./HomeSections";
import {
  ANALYTICS_PALETTE,
  HOME_ACCENT,
  HOME_COLORS,
  HOME_TINTS,
  homeCardCtaStyle,
  homeCardHeaderStyle,
  homeCardStyle,
  homeCardTitleStyle,
  plainStatusTextStyle,
  homeOuterCardStyle,
  iconBlockStyle,
  toneColor,
} from "./home-theme";

// ============================================================================
// Inline icon set — small, serious, stroke-based. No emoji.
// ============================================================================

function Icon({ d, color, size = 18 }: { d: string; color: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d={d} stroke={color} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const ICONS = {
  evidence: "M7 3h7l5 5v13H7zM14 3v5h5M10 13h5M10 17h5",
  matters: "M4 7h5l2 2h9v10H4zM4 7V5h6",
  shield: "M12 3l7 3v6c0 4.4-3 7.4-7 9-4-1.6-7-4.6-7-9V6zM9.5 12l2 2 3.5-3.5",
  report: "M6 3h9l4 4v14H6zM14 3v5h5M9.5 12h6M9.5 16h6",
  inboxIcon: "M4 13l3-8h10l3 8v6H4zM4 13h5l1.5 2.5h3L15 13h5",
  search: "M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5L20 20",
  bell: "M12 3a6 6 0 0 0-6 6v3.5l-1.6 3.2a.7.7 0 0 0 .63 1.01h13.94a.7.7 0 0 0 .63-1.01L18 12.5V9a6 6 0 0 0-6-6Zm-2.2 15a2.4 2.4 0 0 0 4.4 0",
  spark: "M13 3L5 14h6l-1 7 8-11h-6z",
} as const;

// Phase HOME-ENTERPRISE — colours SAMPLED PIXEL-FOR-PIXEL from the
// reference dashboard. The cards are DEEP and dark: a hue-tinted, lighter
// top-left flowing into a near-navy bottom-right (135deg). The icon sits
// in a near-white frosted block and takes the DARK card hue. `chart` is
// the light sparkline tint. `bottomAccent` (intake only) reproduces the
// reference's amber bottom glow. Do NOT brighten these — the reference is
// intentionally low-brightness and premium.
const KPI_SURFACE: Record<
  HomeKpi["key"],
  {
    d: string;
    grad: string;
    icon: string;
    iconBg: string;
    iconBorder: string;
    chart: string;
    bottomAccent?: string;
  }
> = {
  evidence: {
    d: ICONS.evidence,
    grad: "linear-gradient(135deg, #3A2D91 0%, #2A2A78 52%, #1E2665 100%)",
    icon: "#D6BEFF",
    iconBg: "rgba(182, 145, 255, 0.12)",
    iconBorder: "rgba(182, 145, 255, 0.20)",
    chart: "#B88EFB",
  },
  matters: {
    d: ICONS.matters,
    grad: "linear-gradient(135deg, #3157A4 0%, #234080 52%, #1D366D 100%)",
    icon: "#8CCBFF",
    iconBg: "rgba(90, 170, 255, 0.12)",
    iconBorder: "rgba(90, 170, 255, 0.20)",
    chart: "#6EB6FF",
  },
  // B2A-F-03 — the record allowance card (stands where matters stood on a
  // plan without cases); same surface as the evidence card.
  allowance: {
    d: ICONS.evidence,
    grad: "linear-gradient(135deg, #3157A4 0%, #234080 52%, #1D366D 100%)",
    icon: "#8CCBFF",
    iconBg: "rgba(90, 170, 255, 0.12)",
    iconBorder: "rgba(90, 170, 255, 0.20)",
    chart: "#6EB6FF",
  },
  trust: {
    d: ICONS.shield,
    grad: "linear-gradient(135deg, #17516E 0%, #0D4459 52%, #083F52 100%)",
    icon: "#98FFF0",
    iconBg: "rgba(100, 255, 220, 0.10)",
    iconBorder: "rgba(100, 255, 220, 0.18)",
    chart: "#5FD6C8",
  },
  deliverables: {
    d: ICONS.report,
    grad: "linear-gradient(135deg, #5345A2 0%, #36337B 52%, #2C2C6C 100%)",
    icon: "#D7BEFF",
    iconBg: "rgba(192, 150, 255, 0.12)",
    iconBorder: "rgba(192, 150, 255, 0.20)",
    chart: "#B49CFF",
  },
  intake: {
    d: ICONS.inboxIcon,
    grad: "linear-gradient(135deg, #514235 0%, #44382E 52%, #372C25 100%)",
    icon: "#FFD48A",
    iconBg: "rgba(255, 200, 120, 0.12)",
    iconBorder: "rgba(255, 200, 120, 0.20)",
    chart: "#F7A64B",
    bottomAccent: "rgba(247, 166, 75, 0.55)",
  },
};

/** B2A-F-12 — each KPI's fixed name, by KPI key (the subtitle is the projection's). */
const KPI_LABEL_KEY: Record<HomeKpi["key"], TranslationKey> = {
  evidence: "homeKpiEvidence",
  matters: "homeActiveMatters",
  allowance: "homeKpiAllowance",
  trust: "homeKpiTrust",
  deliverables: "homeKpiDeliverables",
  intake: "homeKpiIntake",
};

// ============================================================================
// Header — greeting, search, inbox indicator, ONE primary action.
// ============================================================================

export function HomeHeader({ hero }: { hero: HeroAction }) {
  const expansionCopy = useExpansionCopy();
  // Phase HOME-GREETING — the Home page owns its own identity via a
  // time-of-day greeting. The global header owns Search / Workspace /
  // Notifications / Language / Profile, so those controls are NOT
  // duplicated here (no page search box, no inbox bell). The one
  // retained page action is a neutral navigation CTA (NOT derived from
  // hero.ctaLabel — see home-polish CTA-NORM): a true onboarding user
  // (capture_first) gets "Capture evidence"; everyone else gets the
  // plain "All evidence" list.
  const t = useT();
  const ctx = usePlatformContext();
  const user = ctx.envelope?.user;
  const firstName =
    user?.firstName?.trim() ||
    user?.displayName?.trim().split(/\s+/)[0] ||
    "";

  // Compute the greeting after mount so server/client render agree
  // (the hour is only known on the client → avoids hydration mismatch).
  const [greetingKey, setGreetingKey] = useState<TranslationKey>("homeGreetingWelcome");
  useEffect(() => {
    const h = new Date().getHours();
    setGreetingKey(
      h < 12 ? "homeGreetingMorning" : h < 18 ? "homeGreetingAfternoon" : "homeGreetingEvening",
    );
  }, []);
  const greeting = t(greetingKey);

  // Neutral navigation target — NOT a duplicate of the queue/priorities
  // decision surfaces, and never derived from hero.ctaLabel (which once
  // double-rendered "Review Integrity"). "All evidence" reads plainly
  // across all user types; a brand-new user is nudged to capture first.
  const primary =
    hero.kind === "capture_first"
      ? { label: t("homeCaptureEvidence"), href: "/capture" }
      : { label: t("homeAllEvidence"), href: "/evidence" };

  return (
    <header data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} style={headerWrapStyle} data-home-header>
      <div style={{ minWidth: 0 }}>
        <h1 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={headerTitleStyle}>
          {expansionCopy.text(firstName ? fillCopy(t("homeGreetingWithName"), { greeting, name: firstName }) : greeting)}{expansionCopy.text(" ")}
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} aria-hidden="true">{expansionCopy.text("👋")}</span>
        </h1>
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={headerSubtitleStyle}>{expansionCopy.text(t("homeHeaderSubtitle"))}</p>
      </div>
      <Link href={primary.href} style={headerPrimaryCtaStyle} data-home-primary-cta>
        {primary.label}
      </Link>
    </header>
  );
}

const headerPrimaryCtaStyle: React.CSSProperties = {
  display: "inline-block",
  padding: "10px 18px",
  borderRadius: 10,
  background: "linear-gradient(135deg, #7C3AED 0%, #6D28D9 100%)",
  color: "white",
  fontWeight: 650,
  fontSize: 13.5,
  textDecoration: "none",
  whiteSpace: "nowrap",
  boxShadow: "0 2px 8px rgba(109, 40, 217, 0.30)",
};

// ============================================================================
// Executive Summary — one-glance workspace state (Phase HOME-EXEC).
// Compact band, never duplicates the queue: one state, one sentence,
// one action. All values come from vm.executiveSummary (decision
// engine + trust floors); nothing here invents copy.
// ============================================================================

// EXEC_STATE (the dark band's per-status accent/tint table) was removed
// with the band itself: a white alert takes its severity from the rail, the
// badge and the action, all of which are CSS.

/**
 * THE CRITICAL BANNER — a white card with a red edge.
 *
 * It was a dark navy slab carrying the PROOVRA mark as artwork, with a
 * glass button and a reserved column for the graphic. The single most
 * urgent statement on the page was the one rendered as a marketing panel:
 * the title sat at 15px on a dark ground, the explanation at 12.5px in
 * 78%-opacity slate, and a decorative hexagon took a fifth of the width.
 *
 * The severity now lives where it can be read — a coloured rail, a
 * semantic badge, and an OUTLINED action. Nothing about the decision is
 * changed: the status, the sentence, the secondary signals and the action
 * all still come from `vm.executiveSummary`.
 */
export function ExecutiveSummaryBand({ summary: originalSummary }: { summary: ExecutiveSummary }) {
  const expansionCopy = useExpansionCopy();
  const t = useT();
  const summary = homeExecutiveCopy(originalSummary, expansionCopy.locale);
  return (
    <section data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      className="home-alert"
      data-self-serve-section="executive-summary"
      data-exec-status={summary.overallStatus}
    >
      <span className="home-alert__badge" data-exec-status-chip>
        {summary.statusLabel}
      </span>

      <div className="home-alert__body">
        <div className="home-alert__title" data-exec-title>
          {summary.summaryTitle}
        </div>
        <p className="home-alert__text" data-exec-sentence>
          {summary.summarySentence}
        </p>
        {expansionCopy.text(summary.secondarySignals.length > 0 ? (
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="home-alert__also" data-exec-secondary>
            {expansionCopy.text(fillCopy(t("homeExecAlso"), { signals: summary.secondarySignals.join(" · ") }))}
          </p>
        ) : null)}
      </div>

      {expansionCopy.text(summary.actionHref && summary.actionLabel ? (
        <Link
          href={summary.actionHref}
          data-exec-action
          className="home-alert__action"
          title={expansionCopy.text(summary.recommendedAction ?? undefined)}
        >
          <span>{summary.actionLabel}</span>
          <ArrowRight />
        </Link>
      ) : null)}
    </section>
  );
}

/** The one right-facing arrow every inline Home action uses. */
export function ArrowRight({ size = 15 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden
      style={{ flexShrink: 0 }}
    >
      <path
        d="M9 6l6 6-6 6"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

// ============================================================================
// KPI row — reference-grade cards: icon block, big number, trend,
// sparkline, status dot, soft per-key gradient.
// ============================================================================

function Sparkline({ values, color, uid }: { values: number[]; color: string; uid: string }) {
  const w = 84;
  const h = 30;
  const max = Math.max(...values, 1);
  const step = w / Math.max(1, values.length - 1);
  const pts = values.map(
    (v, i) =>
      [i * step, h - 4 - (v / max) * (h - 9)] as const,
  );
  const line = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const area = `0,${h} ${line} ${w},${h}`;
  const gid = `spark-${uid}`;
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden style={{ display: "block" }}>
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.22" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={area} fill={`url(#${gid})`} />
      <polyline
        points={line}
        fill="none"
        stroke={color}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function KpiRow({ kpis }: { kpis: HomeKpi[] }) {
  const expansionCopy = useExpansionCopy();
  const t = useT();
  return (
    <div data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="home-kpi-grid" data-home-kpi-row>
      {expansionCopy.text(kpis.map((k, index) => {
        const surface = KPI_SURFACE[k.key];
        const tone = toneColor(k.tone);
        return (
          <Link
            key={k.key}
            href={k.href}
            className="home-kpi"
            data-home-kpi-index={index}
            style={{
              ...kpiCardStyle,
              // Reference-accurate: the deep diagonal gradient IS the
              // surface (bright hue top-left → deep navy bottom-right).
              // A hair of top gloss + a soft outer shadow; intake adds
              // the amber bottom glow. No brightening, no heavy inner
              // shadow — the reference is intentionally dark.
              background: surface.bottomAccent
                ? `linear-gradient(0deg, ${surface.bottomAccent} 0%, rgba(0,0,0,0) 14%), ${surface.grad}`
                : surface.grad,
              boxShadow:
                "inset 0 1px 0 rgba(255,255,255,0.08), 0 6px 18px rgba(15,23,42,0.14)",
            }}
            data-home-kpi={k.key}
          >
            <div style={kpiTopStyle}>
              <span
                style={{
                  ...kpiIconBlockStyle,
                  background: surface.iconBg,
                  border: `1px solid ${surface.iconBorder}`,
                }}
              >
                <Icon d={surface.d} color={surface.icon} size={19} />
              </span>
              <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={kpiLabelStyle}>{expansionCopy.text(fixedLabel(t, KPI_LABEL_KEY[k.key], k.label))}</span>
              <span
                aria-hidden
                title={k.tone}
                style={{
                  ...kpiToneDotStyle,
                  background: tone.dot,
                  boxShadow: "0 0 0 2px rgba(255, 255, 255, 0.30)",
                }}
              />
            </div>
            <div style={kpiValueRowStyle}>
              <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={kpiValueStyle}>{expansionCopy.text(k.locked ? "—" : k.value)}</span>
              {expansionCopy.text(k.spark && k.spark.some((v) => v > 0) ? (
                <Sparkline values={k.spark} color={surface.chart} uid={k.key} />
              ) : null)}
              {/* chart colour = surface.chart (sampled from reference) */}
            </div>
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={kpiSubtitleStyle}>
              {expansionCopy.locale === "de" ? expansionCopy.text(k.subtitle
                .replace(/^No active intake links$/, "Keine aktiven Eingangslinks")
                .replace(/^(\d+) needs? attention$/, "Handlungsbedarf: $1")
                .replace(/^(\d+) pending$/, "$1 ausstehend")
                .replace(/^(\d+) failed deliver(?:y|ies)$/, "Fehlgeschlagene Zustellungen: $1")
                .replace(/^(\d+) awaiting review$/, "Prüfung ausstehend: $1")) : k.subtitle}
            </span>
          </Link>
        );
      }))}
    </div>
  );
}

// ============================================================================
// Workspace Priorities — the active-user replacement for onboarding.
// Every row is a real operational counter.
// ============================================================================

/**
 * The pill's tone, and which word of the Operations severity vocabulary it
 * reads as (2026-10-14: the word comes from `operationsCopyFor(locale)`, so a
 * German or Arabic reader never sees an English pill).
 */
const PRIORITY_SEVERITY: Record<
  WorkspacePriority["severity"],
  { severity: "CRITICAL" | "WARNING" | "INFO"; tone: "danger" | "warn" | "neutral" }
> = {
  critical: { severity: "CRITICAL", tone: "danger" },
  warning: { severity: "WARNING", tone: "warn" },
  info: { severity: "INFO", tone: "neutral" },
};

/** Severity tone -> the three pill fills the stylesheet paints. */
const PRIORITY_PILL_TONE: Record<"danger" | "warn" | "neutral", "bad" | "warn" | "info"> = {
  danger: "bad",
  warn: "warn",
  neutral: "info",
};

export function WorkspacePrioritiesCard({
  priorities,
  operations,
}: {
  priorities: WorkspacePriority[];
  /**
   * ATTENTION ARCHITECTURE PHASE 4C (2026-08-22).
   *
   * This prop was `operationalQueue`, and the card used it to render an extra
   * "N reports missing a package" row. Two things were wrong with that:
   *
   *   1. The queue was built from the caller's own notification feed, so a
   *      shared workspace fact was being read out of one person's mailbox.
   *   2. The row DUPLICATED the `complete_packages` priority, which is
   *      derived from the pipeline projection and already appears in the list
   *      above it. The same fact could therefore render twice, from two
   *      sources, with two different counts.
   *
   * The prop is now the canonical workspace Operations summary, and the card
   * uses it for ONE thing: deciding whether it is entitled to say "All clear".
   */
  operations?: HomeViewModel["operations"];
}) {
  const expansionCopy = useExpansionCopy();
  // Phase HOME-INTELLIGENCE — ranked executive summary: top 3 with
  // severity chip, plain-language reason, and a direct action.
  const top = priorities.slice(0, 3);
  const more = priorities.length - top.length;
  /*
   * THE READER'S LANGUAGE (2026-10-14). Every word this card prints about
   * Operations comes from the canonical Operations copy for the active locale;
   * an Operations row's words are derived from what it stands for
   * (`p.operations`) at render time, so neither a locale change nor a
   * workspace switch can leave stale copy behind.
   */
  const locale = useOptionalLocale();
  const copy = operationsCopyFor(locale);
  const textOf = (p: WorkspacePriority) => (p.operations ? operationsRowText(p.operations, locale) : p);

  // PHASE 2.3 / 4C — MAY THIS CARD SAY "ALL CLEAR"?
  //
  // Only when the workspace's Operations summary was read completely. An
  // empty priorities list over an unavailable or bounded read means "we could
  // not see", and printing "All clear" there is the most damaging sentence an
  // operations surface can produce: it is indistinguishable from good news
  // and it is not news at all.
  const mayAssertAllClear = operations ? operations.mayAssertAllClear : false;
  /*
   * STILL LOADING IS NOT UNAVAILABLE.
   *
   * Home publishes each read as it lands, so this card can render before the
   * Operations summary has arrived. `available: false` is a CLAIM — that the
   * summary cannot be had — and it is only true once the read has finished.
   * Rendering it early told an operator their operational status could not be
   * loaded about a workspace that was perfectly healthy, which is why the
   * first attempt at progressive publishing was reverted.
   */
  const operationsLoading = operations?.loadState === "loading";
  const operationsUnavailable =
    operations != null && !operations.available && !operationsLoading;

  /*
   * NINE REASONS, ONE SENTENCE — AND IT NAMED THE WRONG ONE.
   *
   * This card said "Not every source could be read, so this may not be the
   * full picture" for every refusal of the all-clear. There are nine, and they
   * do not mean the same thing.
   *
   * Reproduced against the local fixture, FREE personal workspace with one
   * evidence record: `/v1/ops/summary` returned `readiness: READY`,
   * `complete: true`, `failedSources: []`, `truncatedSources: []`, all ten
   * required sources successful — and `clearRefusalReason:
   * UNRESOLVED_CONDITIONS`, because the sweep found three open worker-level
   * conditions. Every source WAS read. The sentence was false, and it was the
   * one sentence a reader would use to decide whether to trust the page.
   *
   * The workspace priority list is built from evidence, pipeline, report and
   * storage signals; it has no input from operational conditions at all, so a
   * workspace whose only open conditions are platform-shaped renders zero
   * priorities while the all-clear is correctly refused. That combination is
   * what put this card on screen.
   *
   * The server has always sent the reason, and the runtime's own docblock says
   * it is "ordered from most to least specific so the caller renders the most
   * useful sentence". Home now renders it.
   *
   * What does NOT change: no branch here says "All clear". The card still
   * refuses to fabricate a complete summary, which is the contract. It just
   * stops attributing the refusal to a read failure that did not happen.
   */
  const refusal = operations?.clearRefusalReason ?? null;
  const refusalCopy = ((): { title: string; detail: string } => {
    if (operationsUnavailable) {
      return { title: copy.unavailableTitle, detail: copy.health.healthUnavailableNote };
    }
    switch (refusal) {
      // The sweep completed and FOUND things. Not a failure — the opposite.
      case "UNRESOLVED_CONDITIONS":
        return { title: copy.home.unresolvedTitle, detail: copy.home.unresolvedBody };
      // The last complete check is too old to describe the workspace now.
      case "STALE":
        return { title: copy.statusStaleTitle, detail: copy.health.unknownReason.STALE };
      // Nothing has looked yet, a check is running, or it did not finish.
      case "NEVER_RUN":
      case "RUNNING":
      case "FAILED":
      case "STALLED":
        return { title: copy.home.unconfirmedTitle, detail: copy.health.unknownReason[refusal] };
      // The three that genuinely are read failures: a source could not be read
      // completely, so the picture may be partial.
      case "PARTIAL_SOURCES":
      case "TRUNCATED_SOURCE":
      case "INCIDENT_READ_INCOMPLETE":
        return { title: copy.home.unconfirmedTitle, detail: copy.health.unknownReason[refusal] };
      case null:
      default:
        return { title: copy.home.unconfirmedTitle, detail: copy.health.unknownReason.DEFAULT };
    }
  })();
  return (
    <section data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      className="home-card"
      style={homeCardStyle}
      data-self-serve-section="workspace-priorities"
      lang={locale}
      dir={directionFor(locale)}
    >
      <header style={homeCardHeaderStyle}>
        {/* Phase HOME-COPY — "What needs attention" reads more
            directly than "Workspace priorities" (which sounded like
            an enterprise OKR list). Same ordered priority items;
            clearer title for individuals and journalists alike. */}
        <h2 style={homeCardTitleStyle}>{copy.home.heading}</h2>
      </header>
      {expansionCopy.text(top.length === 0 && operationsLoading ? (
        /*
         * The one state this card could not previously express. It says
         * nothing about the workspace — no count, no verdict, no "all clear"
         * and no refusal — because nothing is known yet. It keeps the card's
         * height so the page does not jump when the answer arrives.
         */
        <div style={allClearStyle} data-priorities-loading aria-busy="true">
          <span
            style={iconBlockStyle(HOME_TINTS.warn, 34)}
            aria-hidden="true"
          />
          <div>
            <div
              style={{
                fontSize: 13.5,
                fontWeight: 650,
                color: HOME_COLORS.slate,
              }}
            >
              {copy.home.checkingTitle}
            </div>
            <div style={{ fontSize: 12, color: HOME_COLORS.slate }}>
              {copy.home.checkingBody}
            </div>
          </div>
        </div>
      ) : top.length === 0 && !mayAssertAllClear ? (
        <div
          style={allClearStyle}
          data-priorities-unknown
          data-priorities-refusal={
            operationsUnavailable ? "UNAVAILABLE" : (refusal ?? "UNKNOWN")
          }
        >
          <span style={iconBlockStyle(HOME_TINTS.warn, 34)}>
            <Icon d={ICONS.shield} color={HOME_COLORS.warn} size={17} />
          </span>
          <div>
            <div style={{ fontSize: 13.5, fontWeight: 650, color: HOME_COLORS.slate }}>
              {refusalCopy.title}
            </div>
            <div style={{ fontSize: 12, color: HOME_COLORS.slate }}>
              {refusalCopy.detail}
            </div>
          </div>
        </div>
      ) : top.length === 0 ? (
        <div style={allClearStyle} data-priorities-clear>
          <span style={iconBlockStyle(HOME_TINTS.ok, 34)}>
            <Icon d={ICONS.shield} color={HOME_COLORS.ok} size={17} />
          </span>
          <div>
            <div style={{ fontSize: 13.5, fontWeight: 650, color: HOME_COLORS.okDeep }}>
              {copy.home.clearTitle}
            </div>
            <div style={{ fontSize: 12, color: HOME_COLORS.slate }}>
              {copy.home.clearBody}
            </div>
          </div>
        </div>
      ) : (
        <>
          {/*
            A LIST, not four grey slabs.

            Each item carried its own filled, rounded container, so the card
            read as a stack of cards and the severity chip — the one thing
            that ranks them — sat inside that container to the LEFT of the
            title, competing with it for the start of the line.

            The item is now rows in one white card: title and description on
            the left, the severity pill on the right where the eye can scan
            straight down it, and the action underneath. Same order, same
            severities, same links, same data-* contract.
          */}
          <ul className="home-attn" style={priorityListStyle}>
            {expansionCopy.text(top.map((p) => {
              const sev = PRIORITY_SEVERITY[p.severity];
              const text = textOf(p);
              return (
                <li
                  key={p.key}
                  className="home-attn__item"
                  data-priority={p.key}
                  data-priority-severity={p.severity}
                >
                  <span className="home-attn__title">{text.label}</span>
                  <span
                    className="home-attn__pill"
                    data-priority-chip={p.severity}
                    data-tone={PRIORITY_PILL_TONE[sev.tone]}
                  >
                    {copy.severity[sev.severity].label}
                  </span>
                  {/* Phase HOME-DECISIONS — what it means + what to do. */}
                  <p className="home-attn__text" data-priority-why>
                    {text.whyItMatters}
                  </p>
                  <Link
                    href={p.href}
                    className="home-link"
                    style={{ gridColumn: 1 }}
                    data-priority-action={p.key}
                    title={text.recommendedAction}
                  >
                    {text.actionLabel}
                    <ArrowRight size={14} />
                  </Link>
                </li>
              );
            }))}
            {/*
              ATTENTION ARCHITECTURE PHASE 4C (2026-08-22) — the extra
              "Verification packages to complete" row was REMOVED from here.

              It was built from the notification-feed-derived operational
              queue, and it duplicated the `complete_packages` workspace
              priority already rendered in the list above — same fact, two
              sources, two counts that could disagree. The priority is derived
              from the pipeline projection, which is the domain authority for
              it, so that is the one that stays.
            */}
          </ul>
          {expansionCopy.text(more > 0 ? (
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-priorities-more={more} style={{ display: "block", marginTop: 8, fontSize: 11.5, color: HOME_COLORS.muted }}>
              {expansionCopy.text(fillOperationsCopy(more === 1 ? copy.home.moreOne : copy.home.moreMany, { n: formatOpsNumber(more, locale) }))}
            </span>
          ) : null)}
        </>
      ))}
    </section>
  );
}

// ============================================================================
// Evidence Activity chart — 14-day dual-series, gradient bars, hover
// titles, legend. Pure SVG.
// ============================================================================

/**
 * The listbox's options, built from the SAME table the aggregation reads.
 *
 * Typed out separately they would be a second list to keep in step, and the
 * one that drifts is always the one nobody runs.
 */
const RANGE_OPTIONS = ACTIVITY_RANGES.map((r) => ({ value: r.id, label: r.label }));

/** B2A-F-12 — each range's name in the reader's language, by range id. */
const RANGE_LABEL_KEY: Record<EvidenceActivityRangeId, TranslationKey> = {
  "14d": "homeRange14d",
  "1m": "homeRange1m",
  "3m": "homeRange3m",
  "6m": "homeRange6m",
};

export function EvidenceActivityChart({
  seriesByRange,
}: {
  /** Every range, built from the records already loaded. */
  seriesByRange: Record<EvidenceActivityRangeId, EvidenceActivitySeries>;
}) {
  const expansionCopy = useExpansionCopy();
  const t = useT();
  // B2A-F-12 — the same table, its labels in the reader's language.
  const rangeOptions = RANGE_OPTIONS.map((o) => ({ ...o, label: fixedLabel(t, RANGE_LABEL_KEY[o.value], o.label) }));
  const [rangeId, setRangeId] = useState<EvidenceActivityRangeId>("14d");
  const series = seriesByRange[rangeId] ?? seriesByRange["14d"];
  const hasData = series.totalEvidence > 0 || series.totalReports > 0;

  return (
    <section data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      className="home-card"
      style={{ ...homeOuterCardStyle, height: "100%", display: "flex", flexDirection: "column" }}
      data-self-serve-section="evidence-activity"
    >
      <header style={chartHeaderStyle}>
        {/* Header is title + subtitle stacked left, no decorative icon. */}
        <div style={{ minWidth: 0 }}>
          <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={activityTitleStyle}>{expansionCopy.text(t("homeActivityTitle"))}</h2>
          {/* The trigger beside this already says which range is selected;
              repeating it here said it twice. What the subtitle can add is what
              the reader cannot see from the label — how the columns are grouped,
              and whether the series is capped. */}
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={activitySubtitleStyle}>
            {expansionCopy.text(series.bucketDays > 1
              ? t(series.bucketDays === 7 ? "homeTotalsWeekly" : "homeTotalsFortnightly")
              : t("homeTotalsDaily"))}
            {expansionCopy.text(series.sampled ? ` · ${t("homeLatest100Records")}` : "")}
          </span>
        </div>
        {/*
          THE RANGE IS THE READER'S CHOICE, and it is a secondary one.

          A row of four buttons would take the top of the card and compete with
          the chart; one control states the same four options in the space of a
          chip. Every range reads the records already loaded, so switching costs
          no request and has no loading state.

          `AppListbox` rather than a bare <select>: a native select paints the
          host OS's own control and its own blue selection highlight, which is
          the one surface on the page that does not look like this product. The
          shared primitive is what every other internal filter uses — same
          trigger, same lavender option hover, same purple focus ring.
        */}
        <AppListbox
          value={rangeId}
          options={rangeOptions}
          onChange={setRangeId}
          ariaLabel={expansionCopy.text(t("homeActivityPeriod"))}
          className="home-range-listbox"
        />
        {expansionCopy.text(hasData ? (
          <div style={legendStyle}>
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={legendItemStyle}>
              <span style={{ ...legendSwatchStyle, background: ANALYTICS_PALETTE.evidenceSeries }} />
              {expansionCopy.text(fillCopy(t("homeLegendEvidence"), { count: series.totalEvidence }))}
            </span>
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={legendItemStyle}>
              <span style={{ ...legendSwatchStyle, background: ANALYTICS_PALETTE.reportsSeries }} />
              {expansionCopy.text(fillCopy(t("homeLegendReports"), { count: series.totalReports }))}
            </span>
          </div>
        ) : null)}
      </header>
      {expansionCopy.text(hasData ? (
        <div style={activityChartAreaStyle}>
          <ActivityBars series={series} />
        </div>
      ) : (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={chartEmptyStyle}>{expansionCopy.text(t("homeActivityEmpty"))}</p>
      ))}
    </section>
  );
}

function ActivityBars({ series }: { series: EvidenceActivitySeries }) {
  const expansionCopy = useExpansionCopy();
  const t = useT();
  const W = 760;
  const H = 240;
  const PAD_L = 24;
  const PAD_B = 22;
  const PAD_T = 8;
  const innerW = W - PAD_L - 6;
  const innerH = H - PAD_B - PAD_T;
  const n = series.points.length;
  const group = innerW / n;
  const barW = Math.min(14, group / 2.6);
  // Add y-axis headroom so the tallest bar occupies ~45–65% of the usable
  // plot height instead of touching the top grid line. The DATA is
  // unchanged — only the domain max grows (dataMax 12 → ~18-20), which
  // shortens every bar proportionally and leaves calm space above.
  const dataMax = Math.max(
    1,
    ...series.points.map((p) => Math.max(p.evidence, p.reports)),
  );
  const max = Math.max(dataMax + 1, Math.ceil(dataMax * 1.7));
  const y = (v: number) => PAD_T + innerH - (v / max) * innerH;

  const tickCount = Math.min(4, max);
  const ticks = Array.from({ length: tickCount }, (_, i) =>
    Math.round(((i + 1) / tickCount) * max),
  );

  return (
    <svg data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      style={{ width: "100%", height: "100%", display: "block" }}
      role="img"
      aria-label={expansionCopy.text(fillCopy(t("homeActivityChartAria"), { evidence: series.totalEvidence, reports: series.totalReports }))}
    >
      {expansionCopy.text(ticks.map((t) => (
        <g key={t}>
          <line x1={PAD_L} x2={W - 4} y1={y(t)} y2={y(t)} stroke={ANALYTICS_PALETTE.gridLine} strokeWidth="1" />
          <text x={PAD_L - 6} y={y(t) + 3.5} textAnchor="end" fontSize="9" fill={ANALYTICS_PALETTE.axisText}>
            {t}
          </text>
        </g>
      )))}
      <line x1={PAD_L} x2={W - 4} y1={y(0)} y2={y(0)} stroke={ANALYTICS_PALETTE.gridLine} strokeWidth="1" />
      {expansionCopy.text(series.points.map((p, i) => {
        const cx = PAD_L + i * group + group / 2;
        return (
          <g key={p.dayLabel + i}>
            {/* Baseline marker at EVERY one of the 14 day positions — so
                zero-activity days are visibly present on a continuous
                14-day axis rather than reading as empty gaps. */}
            <circle cx={cx} cy={y(0)} r={1} fill={ANALYTICS_PALETTE.axisText} opacity={0.32} />
            {expansionCopy.text(p.evidence > 0 ? (
              <rect
                x={cx - barW - 1}
                y={y(p.evidence)}
                width={barW}
                height={Math.max(2, y(0) - y(p.evidence))}
                rx={1.5}
                fill={ANALYTICS_PALETTE.evidenceSeries}
              >
                <title>{expansionCopy.text(fillCopy(t(p.evidence === 1 ? "homeBarEvidenceOne" : "homeBarEvidenceOther"), { day: p.dayLabel, count: p.evidence }))}</title>
              </rect>
            ) : null)}
            {expansionCopy.text(p.reports > 0 ? (
              <rect
                x={cx + 1}
                y={y(p.reports)}
                width={barW}
                height={Math.max(2, y(0) - y(p.reports))}
                rx={1.5}
                fill={ANALYTICS_PALETTE.reportsSeries}
              >
                <title>{expansionCopy.text(fillCopy(t(p.reports === 1 ? "homeBarReportsOne" : "homeBarReportsOther"), { day: p.dayLabel, count: p.reports }))}</title>
              </rect>
            ) : null)}
            {expansionCopy.text(i % 2 === 0 ? (
              <text x={cx} y={H - 8} textAnchor="middle" fontSize="9" fill={ANALYTICS_PALETTE.axisText}>
                {p.dayLabel}
              </text>
            ) : null)}
          </g>
        );
      }))}
    </svg>
  );
}

// ============================================================================
// Recent Evidence — list card with per-row trust chip.
// ============================================================================

const TYPE_GLYPHS: Record<string, string> = {
  PHOTO: "IMG",
  VIDEO: "VID",
  AUDIO: "AUD",
  DOCUMENT: "DOC",
  SCREEN: "SCR",
};

export function RecentEvidenceCard({ rows }: { rows: RichRecentEvidenceRow[] }) {
  const expansionCopy = useExpansionCopy();
  const t = useT();
  return (
    <section data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="home-card" style={homeCardStyle} data-self-serve-section="recent-evidence">
      <header style={homeCardHeaderStyle}>
        <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={homeCardTitleStyle}>{expansionCopy.text(t("homeRecentEvidenceTitle"))}</h2>
        <Link href="/evidence" style={homeCardCtaStyle}>
          {expansionCopy.text(t("homeAllEvidenceLink"))}
        </Link>
      </header>
      {rows.length === 0 ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={chartEmptyStyle}>{expansionCopy.text(t("homeRecentEvidenceEmpty"))}</p>
      ) : (
        <ul style={recentListStyle}>
          {rows.slice(0, 3).map((r) => {
            const chip = toneColor(r.trustChip.tone);
            return (
              <li key={r.id} style={{ margin: 0, padding: 0 }}>
                <Link href={r.href} style={recentRowStyle} data-recent-evidence-id={r.id}>
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={typeBadgeStyle} aria-hidden>
                    {expansionCopy.text(TYPE_GLYPHS[r.typeKey] ?? "EVD")}
                  </span>
                  <span style={{ minWidth: 0, flex: 1 }}>
                    <span style={recentTitleStyle}>{r.title}</span>
                    <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={recentMetaStyle}>
                      {r.typeLabel}
                      {expansionCopy.text(r.caseId ? ` · ${t("homeInCase")}` : "")}{expansionCopy.text(" · ")}{expansionCopy.text(formatRelativeShort(r.createdAt, t))}
                    </span>
                  </span>
                  {/* "Report ready" is a fact about the record, not a control.
                      It was a filled capsule beside the file name; it is the
                      same word in the same tone, without the pill. */}
                  <span
                    style={{ ...plainStatusTextStyle(chip.fg), flexShrink: 0 }}
                    data-recent-trust={r.trustChip.tone}
                  >
                    {r.trustChip.label}
                  </span>
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} aria-hidden style={{ color: HOME_COLORS.muted, fontSize: 13 }}>{expansionCopy.text("→")}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function formatRelativeShort(iso: string, t: (key: TranslationKey) => string): string {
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
// Evidence by type — SVG donut + legend (sample-labelled).
// ============================================================================

// Records-by-type donut colours — mapped by the category KEY so each
// evidence type keeps a stable, cohesive analytics hue. Falls back to a
// quiet neutral for any unrecognised key.
const DONUT_COLOR_BY_KEY: Record<string, string> = {
  images: ANALYTICS_PALETTE.images,
  image: ANALYTICS_PALETTE.images,
  photo: ANALYTICS_PALETTE.images,
  photos: ANALYTICS_PALETTE.images,
  documents: ANALYTICS_PALETTE.documents,
  document: ANALYTICS_PALETTE.documents,
  docs: ANALYTICS_PALETTE.documents,
  videos: ANALYTICS_PALETTE.videos,
  video: ANALYTICS_PALETTE.videos,
  audio: ANALYTICS_PALETTE.audio,
  archives: ANALYTICS_PALETTE.archives,
  archive: ANALYTICS_PALETTE.archives,
};

/**
 * A category's colour, by NAME.
 *
 * Never by index: a workspace with no audio must not slide documents onto the
 * videos colour, or the same chart means two different things on two accounts.
 * An unrecognised key takes a neutral slate rather than borrowing the archives
 * orange, which would put two different categories in one colour.
 */
function donutColorForKey(key: string): string {
  return DONUT_COLOR_BY_KEY[key.toLowerCase()] ?? "#94A3B8";
}

// Per-segment premium linear-gradient stops for the donut ring — a subtle
// two-stop sheen per category that flows red → magenta-purple → violet →
// blue → deep navy. Mapped by category KEY; unrecognised keys (folders,
// other, …) fall back to the archives navy so the ring never breaks the
// progression. No glow/neon — just a restrained light→dark within-hue
// gradient. The LEGEND dots stay on the flat ANALYTICS_PALETTE base
// colours so each dot maps exactly to its segment.
export function EvidenceTypeDonutCard({
  distribution,
  preservedFiles,
}: {
  distribution: EvidenceTypeDistribution;
  /**
   * Phase HOME-RECORDS-BY-TYPE — "Preserved files by type" view (one
   * count per EvidencePart). When present, the card renders a Records
   * / Files toggle. Null when the backend aggregate endpoint is
   * unavailable — the toggle is hidden rather than mixing concepts.
   */
  preservedFiles?: EvidenceTypeDistribution | null;
}) {
  const expansionCopy = useExpansionCopy();
  const t = useT();
  const hasFilesView =
    !!preservedFiles && preservedFiles.sampleSize >= 0;
  const [mode, setMode] = useState<"records" | "files">("records");
  const active =
    mode === "files" && preservedFiles ? preservedFiles : distribution;
  const { slices, sampleSize, source } = active;
  const isFilesMode = mode === "files" && !!preservedFiles;
  const isAggregate = source === "workspace-aggregate";
  // Subtitle is provenance-honest: workspace-aggregate counts every
  // active non-deleted row; latest-sample reflects the latest-100 list
  // and is labelled as a sample so users don't mistake it for the
  // whole workspace.
  const subtitle =
    sampleSize > 0
      ? isFilesMode
        ? fillCopy(t(sampleSize === 1 ? "homeFilesPreservedOne" : "homeFilesPreservedOther"), { count: sampleSize })
        : isAggregate
          ? fillCopy(t(sampleSize === 1 ? "homeRecordsByPrimaryOne" : "homeRecordsByPrimaryOther"), { count: sampleSize })
          : fillCopy(t("homeRecordsSampled"), { count: sampleSize })
      : "";
  const subtitleTitle = isFilesMode ? t("homeFilesCountHint") : t("homeRecordsCountHint");
  return (
    <section data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      className="home-card home-analytics-card"
      style={{ ...homeOuterCardStyle, height: "100%" }}
      data-self-serve-section="evidence-types"
    >
      <header style={donutHeaderStyle}>
        {/* Phase HOME-RECORDS-BY-TYPE — record-level by default. When
            the backend aggregate endpoint is reachable, a Files toggle
            exposes the EvidencePart-level view ("Preserved files by
            type") side-by-side without mixing the two concepts. The
            old "Evidence by type" wording implied a file-level count;
            the truthful rename + provenance subtitle make the contract
            explicit. */}
        <div style={{ minWidth: 0 }}>
          <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={donutTitleStyle}>{expansionCopy.text(t("homeRecordsByType"))}</h2>
          <span
            style={donutSubtitleStyle}
            data-evidence-types-subtitle
            title={subtitleTitle}
          >
            {subtitle}
          </span>
        </div>
        {expansionCopy.text(hasFilesView ? (
          <div
            role="tablist"
            aria-label={expansionCopy.text(t("homeRecordsOrFiles"))}
            data-evidence-types-toggle
            style={segmentedControlStyle}
          >
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              role="tab"
              aria-selected={mode === "records"}
              data-evidence-types-tab="records"
              onClick={() => setMode("records")}
              onMouseEnter={(e) => {
                if (mode !== "records")
                  e.currentTarget.style.background = "rgba(124, 58, 237, 0.06)";
              }}
              onMouseLeave={(e) => {
                if (mode !== "records")
                  e.currentTarget.style.background = "transparent";
              }}
              style={{
                ...segmentedButtonStyle,
                background: mode === "records" ? "var(--accent-050, #F2ECFE)" : "transparent",
                color: mode === "records" ? "var(--accent-600, #6D28D9)" : HOME_COLORS.slate,
                border: "1px solid transparent",
              }}
            >
              {expansionCopy.text(t("homeRecords"))}
            </button>
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              role="tab"
              aria-selected={mode === "files"}
              data-evidence-types-tab="files"
              onClick={() => setMode("files")}
              onMouseEnter={(e) => {
                if (mode !== "files")
                  e.currentTarget.style.background = "rgba(124, 58, 237, 0.06)";
              }}
              onMouseLeave={(e) => {
                if (mode !== "files")
                  e.currentTarget.style.background = "transparent";
              }}
              style={{
                ...segmentedButtonStyle,
                background: mode === "files" ? "var(--accent-050, #F2ECFE)" : "transparent",
                color: mode === "files" ? "var(--accent-600, #6D28D9)" : HOME_COLORS.slate,
                border: "1px solid transparent",
              }}
            >
              {expansionCopy.text(t("homePreservedFiles"))}
            </button>
          </div>
        ) : null)}
      </header>
      {expansionCopy.text(sampleSize === 0 ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={chartEmptyStyle}>
          {expansionCopy.text(isFilesMode ? t("homeNoFilesYet") : t("homeTypesEmpty"))}
        </p>
      ) : (
        <div style={donutWrapStyle} className="home-donut-wrap">
          <div style={donutChartColStyle} className="home-donut-col">
            <AnnotatedDonut
              slices={slices}
              total={sampleSize}
              colourFor={donutColorForKey}
              centreLabel={isFilesMode ? t("homeFiles") : t("homeRecords")}
              ariaLabel={
                expansionCopy.text(isFilesMode
                  ? fillCopy(t("homeFilesDonutAria"), { count: sampleSize })
                  : fillCopy(t("homeRecordsDonutAria"), { count: sampleSize }))
              }
              idPrefix={isFilesMode ? "files" : "records"}
            />
            {/* The same numbers as words. Hidden from sight on a wide screen —
                the annotations already say them — and shown on a phone, where
                labels around a ring cannot be read at a usable size. */}
            <DonutReadout
              slices={slices}
              colourFor={donutColorForKey}
              unit={isFilesMode ? "files" : "records"}
            />
          </div>
        </div>
      ))}
    </section>
  );
}

// ============================================================================
// Styles
// ============================================================================


const headerWrapStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 16,
  flexWrap: "wrap",
};
const headerTitleStyle: React.CSSProperties = {
  fontSize: 28,
  fontWeight: 780,
  lineHeight: 1.15,
  margin: 0,
  color: HOME_COLORS.ink,
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
  letterSpacing: -0.5,
};
const headerSubtitleStyle: React.CSSProperties = {
  margin: "6px 0 0 0",
  fontSize: 14,
  lineHeight: 1.5,
  color: HOME_COLORS.slate,
};
const kpiCardStyle: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 12,
  border: "1px solid rgba(255, 255, 255, 0.08)",
  borderRadius: 16,
  padding: "18px 20px 16px",
  textDecoration: "none",
  color: "#ffffff",
  minHeight: 140,
  minWidth: 0,
};
const kpiTopStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 11,
};
// Icon block — subtle, integrated into the card's own colour family
// (per-card bg/border supplied at render). No white, no solid fill, no
// shadow — just soft transparency so the icon melts into the card.
const kpiIconBlockStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: 42,
  height: 42,
  borderRadius: 12,
  flexShrink: 0,
};
const kpiLabelStyle: React.CSSProperties = {
  flex: 1,
  fontSize: 11,
  fontWeight: 700,
  letterSpacing: 0.6,
  textTransform: "uppercase",
  color: "rgba(255, 255, 255, 0.82)",
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
};
const kpiToneDotStyle: React.CSSProperties = {
  width: 8,
  height: 8,
  borderRadius: 999,
  flexShrink: 0,
};
const kpiValueRowStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "flex-end",
  justifyContent: "space-between",
  gap: 8,
  minHeight: 40,
};
const kpiValueStyle: React.CSSProperties = {
  fontSize: 34,
  fontWeight: 700,
  lineHeight: 1,
  color: "#ffffff",
  fontVariantNumeric: "tabular-nums",
  letterSpacing: -0.6,
};
const kpiSubtitleStyle: React.CSSProperties = {
  fontSize: 12,
  lineHeight: 1.4,
  fontWeight: 500,
  color: "rgba(255, 255, 255, 0.66)",
};

const chartHeaderStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "flex-start",
  justifyContent: "space-between",
  marginBottom: 12,
  gap: 10,
  flexWrap: "wrap",
};
// Evidence Activity — refined title/subtitle (no decorative icon block).
const activityTitleStyle: React.CSSProperties = {
  margin: 0,
  fontSize: 15.5,
  fontWeight: 680,
  color: "#172033",
  letterSpacing: -0.1,
};
const activitySubtitleStyle: React.CSSProperties = {
  display: "block",
  marginTop: 2,
  fontSize: 12.5,
  color: "#718096",
};
// Chart-area region — flexes to fill the card so the plot is large, not a
// tiny graphic in a big rectangle.
const activityChartAreaStyle: React.CSSProperties = {
  flex: 1,
  minHeight: 220,
  display: "flex",
};
const chartEmptyStyle: React.CSSProperties = {
  margin: 0,
  padding: "14px 0",
  color: HOME_COLORS.slate,
  fontSize: 13,
  lineHeight: 1.6,
};
const legendStyle: React.CSSProperties = { display: "flex", gap: 14, flexWrap: "wrap" };
const legendItemStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  fontSize: 11.5,
  color: HOME_COLORS.slate,
};
const legendSwatchStyle: React.CSSProperties = {
  display: "inline-block",
  width: 10,
  height: 10,
  borderRadius: 3,
  flexShrink: 0,
};

const recentListStyle: React.CSSProperties = {
  listStyle: "none",
  padding: 0,
  margin: 0,
  display: "flex",
  flexDirection: "column",
  gap: 6,
};
const recentRowStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 10,
  padding: "9px 11px",
  borderRadius: 10,
  background: HOME_COLORS.soft,
  textDecoration: "none",
  color: "inherit",
};
const typeBadgeStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: 38,
  height: 32,
  borderRadius: 9,
  background: HOME_ACCENT.bg,
  color: HOME_ACCENT.ink,
  border: `1px solid ${HOME_ACCENT.border}`,
  fontSize: 10,
  fontWeight: 750,
  letterSpacing: 0.4,
  flexShrink: 0,
};
const recentTitleStyle: React.CSSProperties = {
  display: "block",
  fontSize: 13,
  fontWeight: 620,
  color: HOME_COLORS.ink,
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
};
const recentMetaStyle: React.CSSProperties = {
  display: "block",
  marginTop: 2,
  fontSize: 11,
  color: HOME_COLORS.muted,
};

// Records-by-type header — stacked title/subtitle left, segmented control
// right; aligned to the top so a two-line title never pushes the control.
const donutHeaderStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "flex-start",
  justifyContent: "space-between",
  marginBottom: 18,
  gap: 12,
  flexWrap: "wrap",
};
const donutTitleStyle: React.CSSProperties = {
  margin: 0,
  fontSize: 15.5,
  fontWeight: 700,
  color: "#172033",
  letterSpacing: -0.1,
};
const donutSubtitleStyle: React.CSSProperties = {
  display: "block",
  marginTop: 2,
  fontSize: 12.5,
  fontWeight: 500,
  color: "#94A3B8",
};
// Equal-width two-button segmented control. Fixed per-button min-width so
// "Preserved files" always sits on one line and both buttons match width.
const segmentedControlStyle: React.CSSProperties = {
  display: "inline-flex",
  gap: 6,
  flexShrink: 0,
  borderRadius: 999,
  border: 0,
  padding: 0,
  fontSize: 11.5,
  fontWeight: 600,
  background: "transparent",
  boxShadow: "none",
};
const segmentedButtonStyle: React.CSSProperties = {
  minWidth: 104,
  padding: "5px 12px",
  borderRadius: 999,
  border: 0,
  cursor: "pointer",
  whiteSpace: "nowrap",
  textAlign: "center",
  lineHeight: 1.2,
  transition: "background 120ms ease, color 120ms ease",
};
// Balanced two-column body: donut left (with breathing room), legend right.
/* ONE COLUMN, ALL OF IT.

   This was `160px minmax(0, 1fr)` — a fixed-width chart column beside the
   legend. The legend is gone (each segment carries its own annotation now), so
   the second track held nothing and the donut was pinned to 160px inside a
   600px card: a thumbnail with five categories in it.

   The chart takes the card. */
const donutWrapStyle: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  justifyContent: "center",
  flex: 1,
  minHeight: 300,
};
const donutChartColStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: 0,
};

const priorityListStyle: React.CSSProperties = {
  listStyle: "none",
  padding: 0,
  margin: 0,
  display: "flex",
  flexDirection: "column",
  gap: 6,
};
const allClearStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 12,
  padding: "12px 12px",
  borderRadius: 12,
  background: HOME_TINTS.ok,
  border: "1px solid rgba(5, 150, 105, 0.18)",
};
