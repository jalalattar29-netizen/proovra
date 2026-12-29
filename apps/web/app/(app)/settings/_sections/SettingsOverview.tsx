"use client";
import { controlText, settingsScopeLabel, settingsDeviceLabel } from "../../../../lib/customer-control-labels";
import { useBusinessCopy as useExpansionCopy } from "../../../../lib/business-copy/use-business-copy";

/**
 * Settings — Overview.
 *
 * The landing pane, and now the ONLY personal-account destination: Profile &
 * preferences was a second page that restated the workspace, the plan, the
 * sign-in method and the two-factor state this pane already summarised, then
 * added a language control and a timezone control. Two destinations, one
 * subject. The identity and its preferences live here, beside the summaries
 * they belong to, and `#profile` resolves here.
 *
 * The navigation cards that used to fill the lower half — Account / Workspace /
 * System grids whose only job was to open a pane the rail already lists — are
 * gone. One local navigation authority, and the Overview is an overview.
 *
 * Nothing here fetches or decides. Every figure comes from a canonical source
 * the shell already loaded, and a value that has not loaded, or that this
 * deployment does not project, is omitted rather than guessed at.
 */

import Link from "next/link";
import type { ReactNode } from "react";
import {
  Activity,
  Building2,
  CreditCard,
  ShieldCheck,
} from "lucide-react";

import { formatUserDateTimeCompact } from "../../../../lib/date";
import { describeUserAgent } from "../../../../lib/security/sessionPresentation";

import type { SettingsUiContext } from "../../../../lib/settings/settingsUiContext";
import type { AccountSecuritySummary } from "../../../../lib/security/useAccountSecuritySummary";
import type {
  SettingsNavModel,
  SettingsPaneId,
} from "../../../../lib/settings/settingsNavigation";
import { OverviewSection } from "./OverviewSection";
import { PreferencesSection } from "./PreferencesSection";

export type OverviewFact = { label: string; value: ReactNode };

function SummaryCard({
  icon,
  title,
  headline,
  facts,
  children,
  action,
  testId,
}: {
  icon: ReactNode;
  title: string;
  headline?: ReactNode;
  facts?: OverviewFact[];
  children?: ReactNode;
  action?: ReactNode;
  testId: string;
}) {
  const expansionCopy = useExpansionCopy();
  return (
    <section data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="set-card" data-settings-summary={testId}>
      <header className="set-card__head">
        <span className="set-card__icon" aria-hidden="true">
          {icon}
        </span>
        <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(title)}</h3>
      </header>

      {expansionCopy.text(headline ? <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="set-card__headline">{expansionCopy.text(headline)}</p> : null)}

      {expansionCopy.text(facts && facts.length > 0 ? (
        <dl className="set-facts">
          {expansionCopy.text(facts.map((fact) => (
            <div key={fact.label}>
              <dt data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(fact.label)}</dt>
              <dd>{fact.value}</dd>
            </div>
          )))}
        </dl>
      ) : null)}

      {children}

      {expansionCopy.text(action ? <div className="set-card__action">{action}</div> : null)}
    </section>
  );
}

/**
 * A country code as a readable place, using the browser's own data. Falls back
 * to the code itself rather than to an invented country name.
 */
// `countryName` went with the wide sign-ins row: the compact card states the
// device and the moment, and a country adds a third column it has no width
// for. The location is still on the Security pane, where sessions are managed.

export function SettingsOverview({
  ui,
  security,
  model,
  onOpen,
  roleLabel,
  workspaceStatus,
}: {
  ui: SettingsUiContext;
  security: AccountSecuritySummary;
  model: SettingsNavModel;
  onOpen: (pane: SettingsPaneId) => void;
  roleLabel: string | null;
  workspaceStatus: string | null;
}) {
  const expansionCopy = useExpansionCopy();
  const workspaceTitle = ui.workspaceNameFallback
    ? controlText(ui.activeWorkspaceName, expansionCopy.locale)
    : ui.activeWorkspaceName;
  const can = (pane: SettingsPaneId) => model.allowed.has(pane);
  const workspaceFacts: OverviewFact[] = [];
  if (roleLabel) workspaceFacts.push({ label: "Role", value: roleLabel });
  workspaceFacts.push({
    label: "Type",
    // T-116 — a Personal Workspace with members for a collaboration plan
    // (Team is a plan, not a workspace kind).
    value: controlText(ui.workspaceTypeLabel, expansionCopy.locale),
  });

  const planFacts: OverviewFact[] = [
    { label: "Scope", value: settingsScopeLabel(ui.billing.scopeLabel, expansionCopy.locale) },
  ];
  if (ui.billing.managedByOrgName) {
    planFacts.push({ label: "Managed by", value: ui.billing.managedByOrgName });
  }

  const securityFacts: OverviewFact[] = [
    {
      label: "Two-factor",
      value:
        security.mfaConfigured === null ? (
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="set-muted">{expansionCopy.text("Checking…")}</span>
        ) : security.mfaConfigured ? (
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="set-state" data-tone="ok">{expansionCopy.text("Configured")}</span>
        ) : (
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="set-state" data-tone="attention">{expansionCopy.text("Not configured")}</span>
        ),
    },
  ];
  if (security.loginMethods) {
    securityFacts.push({ label: "Sign-in", value: expansionCopy.text(security.loginMethods) });
  }
  if (typeof security.activeSessions === "number") {
    securityFacts.push({
      label: "Active sessions",
      value: `${security.activeSessions}`,
    });
  }

  const billingHref = ui.billing.billingHref;

  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="set-overview" data-settings-pane="overview">
      <header className="set-pane-head">
        <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Overview")}</h2>
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Your account, its preferences, and the workspace you are working in.")}</p>
      </header>

      {/* IDENTITY — the account, stated properly.
          Profile & preferences is no longer a destination, so this pane owns
          the person: the canonical `OverviewSection` still supplies the
          avatar, the name, the email and the display-name form with its save
          and cancel semantics, WITHOUT its account-facts table (the summary
          cards below state those). The context chips beside it answer "as whom,
          and where" without repeating the cards' own figures. */}
      <section className="set-hero" data-settings-identity>
        <div className="set-hero__identity">
          <OverviewSection ui={ui} security={security} showFacts={false} />
        </div>

        <ul className="set-hero__context" aria-label={expansionCopy.text("Account context")}>
          {expansionCopy.text(roleLabel ? (
            <li>
              <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Role")}</span>
              <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(roleLabel)}</strong>
            </li>
          ) : null)}
          {/* CONTEXT AUTHORITY (2026-09-03) — the labels name the CONTEXT.
              In an organization, `activeWorkspaceName` IS the organization,
              and calling it "Workspace" left an Enterprise administrator
              unable to tell which of the two they were looking at. "Plan" had
              the same problem: an agreement is not a plan, and
              `deriveSettingsUiContext` already computes the word for it
              (`scopeLabel` — "Organization agreement" / "Organization plan" /
              "Personal plan") and was the only thing here not using it. No new
              field, no second commercial calculation. */}
          <li>
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>
              {expansionCopy.text(ui.billing.contextType === "personal"
                ? "Workspace"
                : "Organization")}
            </span>
            <strong>{workspaceTitle}</strong>
          </li>
          <li>
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(ui.billing.scopeLabel)}</span>
            <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(ui.billing.displayPlan)}</strong>
          </li>
        </ul>
      </section>

      {/* ----------------------------------------------------------------
          SUMMARIES
      ---------------------------------------------------------------- */}
      <div className="set-grid set-grid--summary">
        <SummaryCard
          testId="workspace"
          icon={<Building2 size={16} strokeWidth={2} />}
          title={expansionCopy.text("Workspace")}
          headline={
            <>
              {workspaceTitle}
              {expansionCopy.text(workspaceStatus ? (
                <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="set-state" data-tone="ok">
                  {expansionCopy.text(workspaceStatus)}
                </span>
              ) : null)}
            </>
          }
          facts={workspaceFacts}
          action={
            /*
              No action where there is nothing to open: a personal space has
              no workspace settings destination, and a button that opens
              nothing is worse than no button.

              SETTINGS NAVIGATION CORRECTION (2026-09-10) — THE AI FALLBACK IS
              GONE.

              The second branch used to be `can("workspace")` →
              `onOpen("workspace")` under the label "Open workspace settings".
              The `workspace` PANE renders `<AiSection />`; its rail label was
              renamed to "AI & assistance" on 2026-09-03 precisely because
              Settings hosts no workspace-defaults domain, and this CTA was not
              renamed with it. So the only control on the page that promised
              workspace settings opened AI assistance — a label that did not
              match its destination, duplicating a rail entry that already
              opens the same pane under its true name.

              It is NOT renamed to "AI settings": this is the Workspace card,
              AI has its own rail entry, and relabelling a control to justify a
              wrong route is how the contradiction became invisible the first
              time.

              It now points at the destination that genuinely IS workspace
              administration — members, invitations, seats, roles, ownership
              transfer, closure — resolved by the canonical navigation model
              through `resolveRouteAccess`. When that route would refuse this
              actor, `workspaceAdminHref` is null and the card renders no
              action, which is the correct outcome for a Personal Space.
            */
            can("members") ? (
              <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                type="button"
                className="set-action set-action--ink"
                onClick={() => onOpen("members")}
                data-settings-open="members"
              >{expansionCopy.text("Manage members")}</button>
            ) : model.workspaceAdminHref ? (
              <Link data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                className="set-action set-action--ink"
                href={model.workspaceAdminHref}
                data-settings-workspace-admin
              >{expansionCopy.text("Manage workspace access")}</Link>
            ) : null
          }
        />

        <SummaryCard
          testId="plan"
          icon={<CreditCard size={16} strokeWidth={2} />}
          title={expansionCopy.text("Plan")}
          headline={ui.billing.displayPlan}
          facts={planFacts}
          action={
            billingHref ? (
              <Link data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                className="set-action set-action--ink"
                href={billingHref}
                data-settings-billing-link
              >{expansionCopy.text("View billing")}</Link>
            ) : null
          }
        />

        <SummaryCard
          testId="security"
          icon={<ShieldCheck size={16} strokeWidth={2} />}
          title={expansionCopy.text("Security")}
          facts={securityFacts}
          action={
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="app-secondary-action app-secondary-action--lg"
              onClick={() => onOpen("security")}
              data-settings-open="security"
            >{expansionCopy.text("Review security")}</button>
          }
        />

        {/*
          THE TIMEZONE CARD IS GONE, and its absence is the point.

          It restated what Preferences already owns — the saved zone and
          whether it is set — while offering nothing to act on, so Settings
          showed the same fact in three places: this card, the Preferences
          editor, and the Notifications pane that inherits from it. A summary
          card earns its place by telling you something you would otherwise
          have to go and look for; this one sent you to the editor to change
          the value it had just shown you.

          The row is three cards now rather than four with a filler. Nothing
          was invented to take its seat.
        */}
        {/* RECENT SIGN-INS — the fourth summary card.

            It sat in its own full-width row below, which was right while its
            headline was a 120-character User-Agent. It is not any more: the
            device line is `describeUserAgent`, so the card is three short
            rows and belongs beside the other three summaries. Compact, and
            capped at the three the summary already carries. */}
        <SummaryCard
          testId="activity"
          icon={<Activity size={16} strokeWidth={2} />}
          title={expansionCopy.text("Recent sign-ins")}
        >
          {security.recentSignIns.length > 0 ? (
            <ul className="set-signins" data-settings-recent-signins>
              {security.recentSignIns.map((entry) => (
                <li key={entry.id} title={expansionCopy.text(entry.device ?? undefined)}>
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="set-signins__device">
                    {settingsDeviceLabel(describeUserAgent(entry.device), expansionCopy.locale)}
                    {expansionCopy.text(entry.isCurrent ? (
                      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="set-state" data-tone="ok">{expansionCopy.text("This device")}</span>
                    ) : null)}
                  </span>
                  {/* `<time>` carries the unambiguous instant. The visible
                      text is compact because the column is narrow; the ISO
                      value is what a screen reader, a copy-paste and an
                      RTL reader all get, and it does not reorder under
                      bidirectional text the way a punctuated string can. */}
                  <time
                    className="set-signins__when"
                    dateTime={entry.lastSeenAtUtc}
                  >
                    {formatUserDateTimeCompact(entry.lastSeenAtUtc)}
                  </time>
                </li>
              ))}
            </ul>
          ) : (
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="set-muted set-signins__empty">{expansionCopy.text("No recent sign-in activity available.")}</p>
          )}
        </SummaryCard>
      </div>


      {/* ----------------------------------------------------------------
          PREFERENCES. The language and timezone controls that were the only
          unique content on the retired Profile page, on the pane that now
          owns the account.
      ---------------------------------------------------------------- */}
      <section className="set-section" data-settings-preferences>
        <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="set-section__title">{expansionCopy.text("Preferences")}</h3>
        <PreferencesSection />
      </section>
    </div>
  );
}

export default SettingsOverview;
