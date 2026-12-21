"use client";
import { useExpansionCopy } from "../../lib/expansion-copy/use-expansion-copy";

/**
 * PROOVRA Home — Evidence Operations landing page.
 *
 * Phase 7C VISUAL redesign. Home is now a clean, premium landing
 * surface — not the dense "operations center" diagnostic dump it grew
 * into. The default view answers three questions and nothing more:
 *
 *   • What is my workspace state?     → Executive Summary band
 *   • What do I have / what's ready?  → KPI cards
 *   • What needs me right now?        → Action needed + What needs attention
 *   • What did I capture recently?    → Recent evidence + Active matters
 *   • What do I want to do next?      → Primary actions row
 *
 * Everything else — the full trust posture, verification-links board,
 * workspace-health matrix, records-by-type donut, activity chart,
 * activity feed, intake-pipeline detail, report-production detail and
 * storage — is REAL, honest-null data and still shipped, but relegated
 * into a collapsed "Operational detail" disclosure so it doesn't drown
 * the landing page. Nothing was deleted; every data-testid/data-*
 * attribute those cards carry still renders (inside the disclosure).
 *
 * Data source is unchanged: one `useHomeData()` view-model. No new data,
 * no fabricated metrics — empty inputs still yield empty charts and the
 * honest "Not measured"/"—" fallbacks.
 *
 * Frame (Phase 7C): Home sits on the shared `PageShell` like every other
 * authenticated page — PageShell owns the page max-width, gutter and
 * section gap. It does NOT re-apply the home-theme `homePageStyle` outer
 * gutter (that would double the shell's horizontal padding). HomeHeader
 * still renders the greeting + primary CTA, so no `PageHeader` is added
 * (it would duplicate the <h1> and CTA).
 */

import { useState } from "react";

import { useT, type TranslationKey } from "../../app/providers";
import { ProovraAlert } from "../feedback/ProovraAlert";
import { handleTablistKeyDown, panelId, tabId } from "../../lib/a11y/tablist-keyboard";
import { PageShell, PageSection } from "../ui";

import "./home.css";

import { useHomeData } from "./useHomeData";
import { TwoFactorPrompt } from "../identity-security/TwoFactorPrompt";
import {
  ActiveMatters,
  ActivityFeed,
  GettingStartedChecklist,
  HomeSkeleton,
  IntakePipelineCard,
  ReportProductionCard,
  TeamWorkCard,
  TrustStateCard,
  VerificationHealthCard,
  WorkspaceHealthCard,
} from "./HomeSections";
import {
  EvidenceActivityChart,
  EvidenceTypeDonutCard,
  ExecutiveSummaryBand,
  HomeHeader,
  KpiRow,
  RecentEvidenceCard,
  WorkspacePrioritiesCard,
} from "./HomeDashboardSections";
// Track 1A — entitlement decisions come from SERVER-projected vm.features,
// never from the raw plan name.

export function SelfServeHomeDashboard() {
  const expansionCopy = useExpansionCopy();
  const state = useHomeData();
  const [tab, setTab] = useState<HomeTabId>("overview");
  const tr = useT();

  if (state.status === "loading") {
    return (
      <PageShell
        className="self-serve-home"
        data-self-serve-home
        data-self-serve-home-state="loading"
        style={pageShellStyle}
      >
        <HomeSkeleton />
      </PageShell>
    );
  }

  const vm = state.viewModel;
  // Server-projected entitlements (fail-closed booleans), not plan names.
  const intakeIncluded = vm.features.intakeIncluded;

  return (
    // Phase 7C — Home now sits on the shared PageShell frame like every
    // other authenticated page: PageShell owns the page max-width, the
    // horizontal/vertical gutter (`--page-pad-x`/`--page-pad-y`) and the
    // inter-section gap. The old home-theme `homePageStyle` outer gutter
    // is intentionally NOT applied here — letting PageShell own padding
    // avoids the double-gutter home-theme.ts warns about (shell 40px +
    // page 32px). HomeHeader keeps rendering the greeting + primary CTA
    // (data-home-header / data-home-primary-cta), so we deliberately do
    // NOT add a <PageHeader> — that would duplicate the <h1> and CTA.
    <PageShell
      className="self-serve-home"
      data-self-serve-home
      data-self-serve-home-state={state.status}
      data-self-serve-plan={vm.plan ?? "UNKNOWN"}
      style={pageShellStyle}
    >
      {/* Header — time-of-day greeting + one neutral navigation CTA
          (hero-aware: capture-first onboarding vs. "All evidence").
          Search / inbox live in the global app header, not duplicated. */}
      <HomeHeader hero={vm.heroAction} />

      {/* T-034 (stage B) — review step-up needs a second factor; say so
          before the first verdict, not in the middle of one. Gated on the
          server-projected reviewer-operations capability
          (planFeatures.reviewQueuesIncluded, fail-closed), never on a plan
          name (Phase 12 point 7: ClientPlanNameAuthorities = 0). */}
      <TwoFactorPrompt enabled={vm.features.reviewQueuesIncluded === true} />

      {/* F-21 — a transient read failure is said, with a retry, instead of
          rendering as an empty workspace. */}
      {expansionCopy.text(state.status === "error" ? (
        <div data-home-load-error>
          <ProovraAlert
            severity="warning"
            title={expansionCopy.text(tr("homeLoadErrorTitle"))}
            actions={[{ label: tr("homeTryAgain"), onClick: () => state.reload() }]}
          >
            {state.message}
          </ProovraAlert>
        </div>
      ) : null)}

      {/* Enterprise information architecture — the single long page is now
          four focused workspace views (segmented control). Operations,
          Analytics and Activity relocate their modules off the Overview so
          the landing view answers only "what needs my attention now" and
          fits a desktop viewport with minimal scroll. All data wiring is
          unchanged; each module keeps its data-testid/data-* contract. */}
      <div
        className="home-tabs"
        role="tablist"
        aria-label={expansionCopy.text(tr("homeTabsLabel"))}
        data-home-tabs
        // B2A-F-18 — the WAI-ARIA tabs contract: arrows/Home/End move and
        // select, only the selected tab is in the Tab order, and each tab
        // names the panel it controls.
        onKeyDown={(e) => handleTablistKeyDown(e, "home", HOME_TAB_IDS, tab, setTab)}
      >
        {expansionCopy.text(HOME_TABS.map((t) => (
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            key={t.id}
            type="button"
            role="tab"
            id={tabId("home", t.id)}
            aria-controls={panelId("home", t.id)}
            aria-selected={tab === t.id}
            tabIndex={tab === t.id ? 0 : -1}
            className="home-tab"
            data-home-tab={t.id}
            onClick={() => setTab(t.id)}
          >
            {expansionCopy.text(tr(t.labelKey))}
          </button>
        )))}
      </div>

      {expansionCopy.text(tab === "overview" ? (
        <div
          className="home-tabpanel"
          role="tabpanel"
          id={panelId("home", "overview")}
          aria-labelledby={tabId("home", "overview")}
          data-home-tabpanel="overview"
        >
          {/* Operational summary band — one state, one sentence, one action. */}
          <ExecutiveSummaryBand summary={vm.executiveSummary} />

          {/* Five KPI cards — equal-width, equal-height 5-column grid
              (KpiRow renders the .home-kpi-grid internally). */}
          <KpiRow kpis={vm.kpis} />

          {/* Balanced two-column row — Workspace Health (moved here from the
              Analytics tab, in the old Action-Needed slot) beside What Needs
              Attention. The former standalone "Action Needed" queue is gone;
              its missing-package action is merged into What Needs Attention. */}
          {/*
            THE OPERATIONAL BODY — one row, three columns, two headings.

            It was two stacked two-column sections: health beside priorities,
            then recent evidence beside matters. That reads as four equal
            things when it is really two questions — what needs me now, and
            what have I been doing — so the page had no spine and the right
            half repeated the left half's weight.

            Health and priorities now sit together under "What needs you
            now"; the recent work stacks in its own column beside them. The
            headings sit on one line above their columns, so the relationship
            is visible rather than implied by order.
          */}
          <div className="home-overview-heads">
            <div>
              <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="home-section-title">{expansionCopy.text(tr("homeNeedsYouNowTitle"))}</h2>
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="home-section-sub">{expansionCopy.text(tr("homeNeedsYouNowSub"))}</p>
            </div>
            <div>
              <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="home-section-title">{expansionCopy.text(tr("homeRecentWorkTitle"))}</h2>
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="home-section-sub">{expansionCopy.text(tr("homeRecentWorkSub"))}</p>
            </div>
          </div>

          <div className="home-overview-grid" data-home-overview-grid>
            <WorkspaceHealthCard
              metrics={vm.workspaceHealth}
              overall={vm.workspaceHealthOverall}
            />
            {expansionCopy.text(vm.showGettingStarted ? (
              <GettingStartedChecklist
                steps={vm.checklist}
                complete={vm.checklistComplete}
              />
            ) : (
              <WorkspacePrioritiesCard
                priorities={vm.workspacePriorities}
                operations={vm.operations}
              />
            ))}
            <div className="home-overview-col">
              <RecentEvidenceCard rows={vm.richRecentEvidence} />
              {/* B2A-F-04 — no matters card where the plan has no cases. */}
              {expansionCopy.text(vm.features.casesIncluded ? (
                <ActiveMatters rows={vm.activeMatters} summary={vm.caseHealthSummary} />
              ) : null)}
            </div>
          </div>
        </div>
      ) : null)}

      {tab === "operations" ? (
        <div
          className="home-tabpanel"
          role="tabpanel"
          id={panelId("home", "operations")}
          aria-labelledby={tabId("home", "operations")}
          data-home-tabpanel="operations"
        >
          {/* Operational production modules — trust posture, verification
              health, report production, and the intake pipeline. */}
          <PageSection
            title={expansionCopy.text(tr("homeProductionSectionTitle"))}
            description={expansionCopy.text(tr("homeProductionSectionDesc"))}
            style={sectionStyle}
          >
            {/* Row 1 — Verification Summary + Public Verification Links,
                balanced. Row 2 — Report Production (wider track) beside the
                Intake Pipeline, so neither is cramped in a narrow 3-up. */}
            <div className="home-ops-row">
              <VerificationHealthCard health={vm.verificationHealth} />
              <TrustStateCard trust={vm.trustState} />
            </div>
            <div className="home-ops-row-2" style={{ marginTop: 16 }}>
              {/* B2A-F-17 — the Free-allowance copy follows the server's record
                  allowance (a plan with a lifetime record cap), not
                  `!reportsIncluded`, which FREE never satisfies. */}
              <ReportProductionCard
                production={vm.reportProduction}
                isFreePlan={vm.recordAllowance !== null && vm.recordAllowance.cap !== null}
              />
              <IntakePipelineCard
                pipeline={vm.intakePipeline}
                workspaceId={vm.workspaceId}
                onChanged={state.reload}
                locked={!intakeIncluded}
              />
            </div>
          </PageSection>
        </div>
      ) : null}

      {expansionCopy.text(tab === "analytics" ? (
        <div
          className="home-tabpanel"
          role="tabpanel"
          id={panelId("home", "analytics")}
          aria-labelledby={tabId("home", "analytics")}
          data-home-tabpanel="analytics"
        >
          {/* Row 1 — Records by Type + Evidence Activity (balanced two-col;
              Workspace Health moved to Overview). Row 2 — the full-width
              Recent Activity module. Storage lives in the sidebar. */}
          <PageSection
            title={expansionCopy.text(tr("homeAnalyticsSectionTitle"))}
            description={expansionCopy.text(tr("homeAnalyticsSectionDesc"))}
            style={sectionStyle}
          >
            <div className="home-ops-row">
              <EvidenceTypeDonutCard
                distribution={vm.typeDistribution}
                preservedFiles={vm.preservedFilesByType}
              />
              <EvidenceActivityChart seriesByRange={vm.activitySeriesByRange} />
            </div>
            <div style={{ marginTop: 16 }}>
              <ActivityFeed groups={vm.activity} />
            </div>
          </PageSection>

          {/* Team Work — a collaboration plan with other members (T-109). */}
          {expansionCopy.text(vm.teamWork ? <TeamWorkCard team={vm.teamWork} /> : null)}
        </div>
      ) : null)}
    </PageShell>
  );
}

type HomeTabId = "overview" | "operations" | "analytics";

// B2A-F-12 — the tab names come from the dictionary (useT), by key.
const HOME_TABS: ReadonlyArray<{ id: HomeTabId; labelKey: TranslationKey }> = [
  { id: "overview", labelKey: "homeTabOverview" },
  { id: "operations", labelKey: "homeTabOperations" },
  { id: "analytics", labelKey: "homeTabAnalytics" },
];
const HOME_TAB_IDS: ReadonlyArray<HomeTabId> = HOME_TABS.map((t) => t.id);

// Phase 7C — PageShell owns the page frame (max-width, `--page-pad-x`,
// `--page-pad-y`, section gap), matching every other authenticated page.
// We do NOT re-apply the home-theme `homePageStyle` outer gutter here —
// that would double the shell's horizontal padding.
const pageShellStyle: React.CSSProperties = { paddingBottom: 40 };
// PageSection already owns its header margin; kill the extra block so the
// section title sits tight above its cards.
const sectionStyle: React.CSSProperties = { display: "block" };
// minmax(0, …) keeps charts/lists from forcing horizontal overflow on
// narrow viewports; auto-fit collapses to one column under ~720px. Gaps
// tightened (16px) so the dashboard reads dense + premium, not spread out.
