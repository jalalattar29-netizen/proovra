"use client";
import {useAdvancedCopy as useExpansionCopy} from "../../lib/advanced-copy/use-advanced-copy";

/**
 * Phase 32.8E — Governance Control Plane.
 *
 * Replaces the previous widget-collection governance page with an
 * operational control-plane view sourced from
 * `/v1/governance/control-plane`. Surfaces posture, preservation,
 * retention/destruction, export governance, policy snapshot, and
 * governance-tagged incidents. No fabricated admin dashboard, no fabricated
 * charts, no legal admissibility claims.
 */

import { identifierLabel } from "@proovra/shared";
import { toSafeUserError } from "../../lib/feedback/toSafeUserError";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";

import { apiFetch } from "../../lib/api";
import {
  CapabilityDegradedPanel,
  useActiveSpaceId,
  useCan,
  usePlatformContext,
} from "../../lib/platform-context";
import { useHealthDestination } from "../../lib/navigation/healthDestination";
import { ContextualHelp } from "../contextual-help/ContextualHelp";
import { humaniseCode } from "../../lib/ots-presentation";
// Phase 7D — shared enterprise design-system primitives. VISUAL-only
// migration of the control-plane's bespoke panels/tiles/chips. Deep-imported
// per the barrel contract (the ui/index barrel still serves the LEGACY
// Card/Button/Badge to older call sites). No structural / contract change:
// every data-governance-* attribute, tab-state hook, honesty note and the
// canonical `app-tabs` hero/tab structure are preserved.
import { Card } from "../ui/Card";
import { ExportSnapshotsPanel } from "./ExportSnapshotsPanel";
import { Badge } from "../ui/Badge";
import { hasRunbook, resolveRunbookSlug } from "../../lib/runbooks/slugs.generated";
import type { GovernanceControlPlaneEnvelope, SectionStatus } from "./types";

// CR1.6 — The legacy `no_workspace` LoadState branch was removed.
// PageRouteGate (governance.hub, ORGANIZATION_ONLY) gates entry and
// the in-component capability check (GOVERNANCE_VIEW) renders the
// canonical CapabilityDegradedPanel for personal users. The previous
// `ShellNoWorkspace` render was unreachable dead code.
type LoadState =
  | { status: "loading" }
  | { status: "ready"; envelope: GovernanceControlPlaneEnvelope }
  | { status: "auth_error"; code: "auth_required" | "permission_denied" }
  | { status: "unavailable"; message: string };

type TabKey =
  | "posture"
  | "preservation"
  | "retention"
  | "exports"
  | "policy"
  | "incidents";

export function GovernanceControlPlane() {
  const expansionCopy = useExpansionCopy();
  const ctx = usePlatformContext();
  // Phase 38.15 — migrated off the legacy workspace-gate hook. The
  // /governance page is already wrapped in <PageRouteGate
  // routeId="governance.hub"> (ORGANIZATION_ONLY) so by the time
  // this component renders the actor has an active organization
  // workspace AND the GOVERNANCE_VIEW capability. We read the
  // active-space id directly; loading is a transient state.
  const teamId = useActiveSpaceId();
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const router = useRouter();
  const params = useSearchParams();
  const fromUrl = params.get("tab");
  const tabKeys: TabKey[] = ["posture", "preservation", "retention", "exports", "policy", "incidents"];
  const urlTab = tabKeys.includes(fromUrl as TabKey) ? fromUrl as TabKey : "posture";
  const [tab, setTabState] = useState<TabKey>(urlTab);
  useEffect(() => { setTabState(urlTab); }, [urlTab]);
  const setTab = (next: TabKey) => {
    setTabState(next);
    const query = new URLSearchParams(params.toString());
    if (next === "posture") query.delete("tab");
    else query.set("tab", next);
    router.replace("/governance" + (query.size ? "?" + query.toString() : ""), { scroll: false });
  };

  const load = useCallback(async () => {
    if (!teamId) return;
    setState({ status: "loading" });
    try {
      const envelope = (await apiFetch(
        `/v1/governance/control-plane?teamId=${encodeURIComponent(teamId)}`,
        { method: "GET" },
      )) as GovernanceControlPlaneEnvelope;
      setState({ status: "ready", envelope });
    } catch (err) {
      const e = err as { message?: string; statusCode?: number };
      if (e.statusCode === 401)
        setState({ status: "auth_error", code: "auth_required" });
      else if (e.statusCode === 403)
        setState({ status: "auth_error", code: "permission_denied" });
      else
        setState({
          status: "unavailable",
          message: toSafeUserError(e, { message: "Unable to load governance control plane." }).message,
        });
    }
  }, [teamId]);

  useEffect(() => {
    if (!teamId) {
      setState({ status: "loading" });
      return;
    }
    void load();
  }, [teamId, load]);

  // Phase 32.8 Foundation — canonical capability gate. Personal
  // workspaces (GOVERNANCE_VIEW = false) render the structured
  // CapabilityDegradedPanel instead of a plain-text fallback.
  if (ctx.envelope && !ctx.can("GOVERNANCE_VIEW")) {
    return (
      <div className="cc-page" data-governance-capability-degraded>
        <CapabilityDegradedPanel
          surface="Governance"
          requiredCapability="GOVERNANCE_VIEW"
          reason="Governance Control Plane oversees evidence preservation, retention, destruction, exports, and policy posture across a team. It activates when you switch into a workspace."
          alternatives={[
            { label: "View your evidence", href: "/evidence" },
            { label: "Manage your cases", href: "/cases" },
            { label: "Review billing & plan", href: "/billing" },
          ]}
        />
      </div>
    );
  }

  if (state.status === "loading") return <ShellLoading />;
  if (state.status === "auth_error")
    return <ShellAuthError code={state.code} />;
  if (state.status === "unavailable")
    return <ShellUnavailable message={state.message} />;

  const env = state.envelope;
  // Phase 32.8 Foundation cleanup — visibility decisions read from
  // the canonical capability map, not from local role string equality.
  const isTeam = ctx.envelope?.flags.isTeamWorkspace === true;
  const isAdmin = ctx.can("GOVERNANCE_ACT");

  return (
    <div className="cc-page" data-governance-control-plane>
      <header className="cc-page-header">
        <div>
          <div className="cc-kicker">{expansionCopy.text("Compliance · Preservation · Retention")}</div>
          <h1 className="cc-title">{expansionCopy.text("Governance Control Plane")}</h1>
          <p className="cc-subtitle">{expansionCopy.text("Operational governance for evidence preservation, retention, and export. Preservation controls are workspace policy — they do not assert legal admissibility or authenticity of any record.")}</p>
        </div>
        <div className="cc-meta">
          <span data-governance-scope={env.workspace.scope}>
            {env.workspace.scope === "PERSONAL"
              ? expansionCopy.text("Personal workspace")
              : expansionCopy.text("Workspace")}
          </span>
          <span data-governance-role={env.workspace.role}>{expansionCopy.text("Role: ")}{humaniseCode(env.workspace.role)}
          </span>
          <span title={env.generatedAt}>{expansionCopy.text("Refreshed ")}{relTime(env.generatedAt)}</span>
        </div>
      </header>

      {/* Contextual help, collapsed by default so the governance
          posture surface stays primary. */}
      <ContextualHelp surface="governance" collapsedByDefault />

      {/* Phase 32.8C FINAL-3 — capability degradation, not page hiding.
          Personal workspace renders an enterprise-lite governance surface.
          Team-only mutating actions (policy editing, hold approval,
          retention decisions) are gated at the route level via existing
          permission checks; the read surfaces remain accessible so an
          operator can see preservation posture in personal scope too. */}
      {!isTeam ? (
        <div
          className="cc-section-note"
          data-governance-personal-banner
          data-cc-section-status="not_applicable"
          role="status"
        >{expansionCopy.text("Personal workspace — governance surfaces render in read-only enterprise-lite mode. Team-only mutating actions (policy editing, hold approval, retention decisions, export governance) are disabled with clear labels. Switch to a workspace to enable the full governance control plane.")}</div>
      ) : null}
      {(
        <>
          {/* Phase 32.8C FINAL-3 — tabs render for every workspace scope.
              Subsections handle their own status (ok / not_applicable) via
              the standard SectionStatus contract; team-only mutating
              actions are gated at the route level. */}
          <nav className="app-tabs" role="tablist" aria-label={expansionCopy.text("Governance tabs")} onKeyDown={event => {
            const direction = getComputedStyle(event.currentTarget).direction === "rtl" ? -1 : 1;
            const at = tabKeys.indexOf(tab);
            const next = event.key === "Home" ? 0 : event.key === "End" ? tabKeys.length - 1
              : event.key === "ArrowRight" ? (at + direction + tabKeys.length) % tabKeys.length
              : event.key === "ArrowLeft" ? (at - direction + tabKeys.length) % tabKeys.length : null;
            if (next === null) return;
            event.preventDefault();
            setTab(tabKeys[next]);
            document.getElementById("governance-tab-" + tabKeys[next])?.focus();
          }}>
            {(
              [
                ["posture", "Posture"],
                ["preservation", "Preservation"],
                ["retention", "Retention & Destruction"],
                ["exports", "Export Governance"],
                ["policy", "Policy"],
                ["incidents", "Incidents"],
              ] as Array<[TabKey, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                id={"governance-tab-" + key}
                aria-controls={"governance-panel-" + key}
                tabIndex={tab === key ? 0 : -1}
                aria-selected={tab === key}
                className={`app-tab ${tab === key ? "is-active" : ""}`}
                onClick={() => setTab(key)}
                data-governance-tab={key}
              >
                {expansionCopy.text(label)}
              </button>
            ))}
          </nav>

          <div id="governance-panel-posture" role="tabpanel" aria-labelledby="governance-tab-posture" hidden={tab !== "posture"} tabIndex={0}>
            {tab === "posture" && <PostureTab env={env} />}
          </div>
          <div id="governance-panel-preservation" role="tabpanel" aria-labelledby="governance-tab-preservation" hidden={tab !== "preservation"} tabIndex={0}>
            {tab === "preservation" && <PreservationTab env={env} />}
          </div>
          <div id="governance-panel-retention" role="tabpanel" aria-labelledby="governance-tab-retention" hidden={tab !== "retention"} tabIndex={0}>
            {tab === "retention" && <RetentionTab env={env} />}
          </div>
          <div id="governance-panel-exports" role="tabpanel" aria-labelledby="governance-tab-exports" hidden={tab !== "exports"} tabIndex={0}>
            {tab === "exports" && <><ExportTab env={env} /><ExportSnapshotsPanel teamId={env.workspace.id} /></>}
          </div>
          <div id="governance-panel-policy" role="tabpanel" aria-labelledby="governance-tab-policy" hidden={tab !== "policy"} tabIndex={0}>
            {tab === "policy" && <PolicyTab env={env} isAdmin={isAdmin} />}
          </div>
          <div id="governance-panel-incidents" role="tabpanel" aria-labelledby="governance-tab-incidents" hidden={tab !== "incidents"} tabIndex={0}>
            {tab === "incidents" && <IncidentsTab env={env} />}
          </div>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Posture tab
// ---------------------------------------------------------------------------

function PostureTab({ env }: { env: GovernanceControlPlaneEnvelope }) {
  const expansionCopy = useExpansionCopy();
  const p = env.sections.posture;
  if (p.status !== "ok" || !p.data) {
    return (
      <section className="cc-section" data-tab-body="posture">
        <header className="cc-section-header">
          <h2 className="cc-section-title">{expansionCopy.text("Posture")}</h2>
        </header>
        <SectionNote status={p.status} kind="posture" />
      </section>
    );
  }
  const d = p.data;
  const tiles = [
    {
      key: "evidence_holds",
      label: "Active legal holds",
      value: d.activeLegalHoldsCount,
    },
    {
      key: "case_holds",
      label: "Case-level holds",
      value: d.activeCaseLegalHoldsCount,
    },
    {
      key: "retention_candidates",
      label: "Retention candidates",
      value: d.retentionCandidatesCount,
    },
    {
      key: "pending_destruction",
      label: "Pending destruction reviews",
      value: d.pendingDestructionReviewsCount,
    },
    {
      key: "active_policies",
      label: "Active retention policies",
      value: d.activePoliciesCount,
    },
    {
      key: "policy_conflicts",
      label: "Policy conflicts",
      value: d.policyConflictsCount,
      severe: d.policyConflictsCount > 0,
    },
  ];
  return (
    <section className="cc-section" data-tab-body="posture">
      <header className="cc-section-header">
        <h2 className="cc-section-title">{expansionCopy.text("Posture")}</h2>
      </header>
      <div
        data-governance-posture-tiles
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))",
          gap: 12,
        }}
      >
        {tiles.map((t) => (
          <Card
            key={t.key}
            variant="status"
            tone={t.severe ? "risk" : "neutral"}
            padding="compact"
            data-governance-posture-tile={t.key}
            data-cc-tile-severe={t.severe ? "true" : "false"}
          >
            <span
              style={{
                display: "block",
                fontSize: 26,
                fontWeight: 700,
                lineHeight: 1.1,
                color: t.severe
                  ? "var(--status-risk-fg, #991b1b)"
                  : "var(--ink-primary, #0f172a)",
              }}
            >
              {t.value}
            </span>
            <span
              style={{
                display: "block",
                marginTop: 4,
                fontSize: 13,
                color: "var(--ink-secondary, #475569)",
              }}
            >
              {expansionCopy.text(t.label)}
            </span>
          </Card>
        ))}
      </div>
      <div className="cc-section-foot">{expansionCopy.text("Policy source:")}{" "}
        <span data-governance-policy-source={d.policySource}>
          {d.policySource === "workspace_row"
            ? expansionCopy.text("workspace policy row")
            : expansionCopy.text("platform default")}
        </span>
        {!d.caseLegalHoldsEnabled ? (
          <>
            {" · "}
            <span
              data-governance-case-holds-status="disabled"
              data-cc-section-status="degraded"
            >{expansionCopy.text("Case-level holds subsystem unavailable for this workspace.")}</span>
          </>
        ) : null}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Preservation tab
// ---------------------------------------------------------------------------

function PreservationTab({ env }: { env: GovernanceControlPlaneEnvelope }) {
  const expansionCopy = useExpansionCopy();
  const p = env.sections.preservation;
  if (p.status === "unavailable" || !p.data) {
    return (
      <section className="cc-section" data-tab-body="preservation">
        <header className="cc-section-header">
          <h2 className="cc-section-title">{expansionCopy.text("Preservation")}</h2>
        </header>
        <SectionNote status={p.status} kind="preservation" />
      </section>
    );
  }
  const { evidenceHolds, caseHolds } = p.data;
  return (
    <section className="cc-section" data-tab-body="preservation">
      <header className="cc-section-header">
        <h2 className="cc-section-title">{expansionCopy.text("Preservation")}</h2>
      </header>
      <div className="cases-preservation-grid">
        <div data-governance-preservation="evidence-holds">
          <h3 className="cases-preservation-heading">{expansionCopy.text("Evidence-level legal holds · ")}{evidenceHolds.length}
          </h3>
          {evidenceHolds.length === 0 ? (
            <div className="cc-section-note">{expansionCopy.text("No evidence-level holds placed.")}</div>
          ) : (
            <ul className="cases-list">
              {evidenceHolds.map((h) => (
                <li
                  key={h.id}
                  className="cases-row"
                  data-governance-hold-id={h.id}
                  data-governance-hold-status={h.status}
                >
                  <Link
                    href={`/evidence/${h.evidenceId}`}
                    className="cases-row-link"
                  >
                    <div className="cases-row-main">
                      <span className="cases-row-title">{expansionCopy.text("Evidence ")}{h.evidenceId.slice(0, 8)}
                      </span>
                      <span className="cases-row-scope">{expansionCopy.text(identifierLabel(h.status))}</span>
                    </div>
                    <div className="cases-row-meta">
                      {h.reason ? <span>{h.reason}</span> : null}
                      <time dateTime={h.placedAtUtc}>{expansionCopy.text("Placed ")}{relTime(h.placedAtUtc)}
                      </time>
                      {h.releasedAtUtc ? (
                        <time dateTime={h.releasedAtUtc}>{expansionCopy.text("Released ")}{relTime(h.releasedAtUtc)}
                        </time>
                      ) : null}
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div data-governance-preservation="case-holds">
          <h3 className="cases-preservation-heading">{expansionCopy.text("Case-level holds · ")}{caseHolds.length}
          </h3>
          {caseHolds.length === 0 ? (
            <div className="cc-section-note">{expansionCopy.text("No case-level legal holds placed.")}</div>
          ) : (
            <ul className="cases-list">
              {caseHolds.map((h) => (
                <li
                  key={h.id}
                  className="cases-row"
                  data-governance-case-hold-id={h.id}
                  data-governance-hold-status={h.status}
                >
                  <Link
                    href={`/cases/${h.caseId}`}
                    className="cases-row-link"
                  >
                    <div className="cases-row-main">
                      <span className="cases-row-title">{h.title}</span>
                      <span className="cases-row-scope">{expansionCopy.text(identifierLabel(h.status))}</span>
                    </div>
                    <div className="cases-row-meta">
                      <time dateTime={h.placedAtUtc}>{expansionCopy.text("Placed ")}{relTime(h.placedAtUtc)}
                      </time>
                      {h.releasedAtUtc ? (
                        <time dateTime={h.releasedAtUtc}>{expansionCopy.text("Released ")}{relTime(h.releasedAtUtc)}
                        </time>
                      ) : null}
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <div className="cc-section-foot">{expansionCopy.text("Legal preservation is a workspace operational control. It does not assert legal admissibility or authenticity of any record.")}</div>
      {p.status === "degraded" ? (
        <SectionNote status="degraded" kind="preservation" />
      ) : null}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Retention + destruction tab
// ---------------------------------------------------------------------------

function RetentionTab({ env }: { env: GovernanceControlPlaneEnvelope }) {
  const expansionCopy = useExpansionCopy();
  const r = env.sections.retention;
  if (r.status === "unavailable" || !r.data) {
    return (
      <section className="cc-section" data-tab-body="retention">
        <header className="cc-section-header">
          <h2 className="cc-section-title">{expansionCopy.text("Retention & Destruction")}</h2>
        </header>
        <SectionNote status={r.status} kind="retention" />
      </section>
    );
  }
  const { candidates, pendingDestructionReviews } = r.data;
  return (
    <section className="cc-section" data-tab-body="retention">
      <header className="cc-section-header">
        <h2 className="cc-section-title">{expansionCopy.text("Retention & Destruction")}</h2>
      </header>
      <div className="cases-preservation-grid">
        <div data-governance-retention="candidates">
          <h3 className="cases-preservation-heading">{expansionCopy.text("Retention candidates · ")}{candidates.length}
          </h3>
          {candidates.length === 0 ? (
            <div className="cc-section-note">{expansionCopy.text("No retention candidates awaiting review.")}</div>
          ) : (
            <ul className="cases-list">
              {candidates.map((c) => (
                <li
                  key={c.id}
                  className="cases-row"
                  data-governance-retention-id={c.id}
                >
                  <Link
                    href={`/evidence/${c.evidenceId}`}
                    className="cases-row-link"
                  >
                    <div className="cases-row-main">
                      <span className="cases-row-title">{expansionCopy.text("Evidence ")}{c.evidenceId.slice(0, 8)}
                      </span>
                      <span className="cases-row-scope">{expansionCopy.text(identifierLabel(c.status))}</span>
                    </div>
                    <div className="cases-row-meta">
                      <time dateTime={c.createdAt}>{expansionCopy.text("Proposed ")}{relTime(c.createdAt)}
                      </time>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div data-governance-retention="destruction-reviews">
          <h3 className="cases-preservation-heading">{expansionCopy.text("Pending destruction reviews · ")}{pendingDestructionReviews.length}
          </h3>
          {pendingDestructionReviews.length === 0 ? (
            <div className="cc-section-note">{expansionCopy.text("No destruction reviews pending.")}</div>
          ) : (
            <ul className="cases-list">
              {pendingDestructionReviews.map((d) => (
                <li
                  key={d.id}
                  className="cases-row"
                  data-governance-destruction-id={d.id}
                  data-governance-destruction-status={d.status}
                >
                  <Link
                    href="/governance/destruction"
                    className="cases-row-link"
                  >
                    <div className="cases-row-main">
                      <span className="cases-row-title">{expansionCopy.text("Destruction ")}{d.id.slice(0, 8)}
                      </span>
                      <span className="cases-row-scope">{expansionCopy.text(identifierLabel(d.status))}</span>
                    </div>
                    <div className="cases-row-meta">
                      <span>{expansionCopy.text("Evidence ")}{d.evidenceId.slice(0, 8)}</span>
                      <time dateTime={d.createdAt}>{expansionCopy.text("Created ")}{relTime(d.createdAt)}
                      </time>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <div className="cc-section-foot">{expansionCopy.text("Destruction execution requires admin role + step-up authentication and continues through the existing audited destruction-review endpoints. This page does not execute destructions.")}</div>
      {r.status === "degraded" ? (
        <SectionNote status="degraded" kind="retention" />
      ) : null}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Export governance tab
// ---------------------------------------------------------------------------

function ExportTab({ env }: { env: GovernanceControlPlaneEnvelope }) {
  const expansionCopy = useExpansionCopy();
  const x = env.sections.exportGovernance;
  if (x.status !== "ok" || !x.data) {
    return (
      <section className="cc-section" data-tab-body="exports">
        <header className="cc-section-header">
          <h2 className="cc-section-title">{expansionCopy.text("Export Governance")}</h2>
        </header>
        <SectionNote status={x.status} kind="exports" />
      </section>
    );
  }
  const d = x.data;
  return (
    <section className="cc-section" data-tab-body="exports">
      <header className="cc-section-header">
        <h2 className="cc-section-title">{expansionCopy.text("Export Governance")}</h2>
      </header>
      <div
        data-governance-export-tiles
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))",
          gap: 12,
        }}
      >
        <GateTile
          data-governance-gate-tile="report"
          label={expansionCopy.text("Report downloads")}
          allowed={d.gateFlags.allowReportDownload}
        />
        <GateTile
          data-governance-gate-tile="package"
          label={expansionCopy.text("Package downloads")}
          allowed={d.gateFlags.allowPackageDownload}
        />
        <GateTile
          data-governance-gate-tile="public_verify"
          label={expansionCopy.text("Public verify")}
          allowed={d.gateFlags.allowPublicVerify}
        />
        <GateTile
          data-governance-gate-tile="original"
          label={expansionCopy.text("Original file download")}
          allowed={d.gateFlags.allowOriginalDownload}
        />
      </div>
      <header className="cc-section-header" style={{ marginTop: 12 }}>
        <h3 className="cc-section-title">{expansionCopy.text("Recent export blocks · ")}{d.recentBlocks.length}
        </h3>
      </header>
      {d.recentBlocks.length === 0 ? (
        <div className="cc-section-note">{expansionCopy.text("No evidence currently shows a package gate-block.")}</div>
      ) : (
        <ul className="cases-list" data-governance-export-blocks>
          {d.recentBlocks.map((b) => (
            <li
              key={b.evidenceId}
              className="cases-row"
              data-governance-export-block-evidence={b.evidenceId}
            >
              <Link
                href={`/evidence/${b.evidenceId}`}
                className="cases-row-link"
              >
                <div className="cases-row-main">
                  <span className="cases-row-title">{expansionCopy.text("Evidence ")}{b.evidenceId.slice(0, 8)}
                  </span>
                  <span className="cases-row-scope" data-governance-export-outcome={b.outcome}>
                    {expansionCopy.text(identifierLabel(b.outcome ?? "blocked"))}
                  </span>
                </div>
                <div className="cases-row-meta">
                  <span>{b.reason}</span>
                  {b.blockedAtUtc ? (
                    <time dateTime={b.blockedAtUtc}>{expansionCopy.text("Blocked ")}{relTime(b.blockedAtUtc)}
                    </time>
                  ) : null}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * Export-gate posture tile. Migrated to the shared Card + Badge primitives.
 * The `data-governance-gate-tile` contract attribute is passed through
 * untouched via `...rest` onto the Card element. Allowed / Blocked reads
 * honestly straight from the envelope gate flags — no fabricated state.
 */
function GateTile({
  label,
  allowed,
  ...rest
}: {
  label: string;
  allowed: boolean;
} & Record<`data-${string}`, string>) {
  const expansionCopy = useExpansionCopy();
  return (
    <Card variant="admin" padding="compact" {...rest}>
      <Badge tone={allowed ? "verified" : "risk"} dot>
        {allowed ? expansionCopy.text("Allowed") : expansionCopy.text("Blocked")}
      </Badge>
      <span
        style={{
          display: "block",
          marginTop: 8,
          fontSize: 13,
          color: "var(--ink-secondary, #475569)",
        }}
      >
        {label}
      </span>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Policy tab
// ---------------------------------------------------------------------------

function PolicyTab({
  env,
  isAdmin,
}: {
  env: GovernanceControlPlaneEnvelope;
  isAdmin: boolean;
}) {
  const expansionCopy = useExpansionCopy();
  const p = env.sections.policy;
  if (p.status !== "ok" || !p.data) {
    return (
      <section className="cc-section" data-tab-body="policy">
        <header className="cc-section-header">
          <h2 className="cc-section-title">{expansionCopy.text("Policy")}</h2>
        </header>
        <SectionNote status={p.status} kind="policy" />
      </section>
    );
  }
  const d = p.data;
  const rows = [
    {
      key: "retention_days",
      label: "Default retention",
      value: d.defaultRetentionDays
        ? `${d.defaultRetentionDays} days`
        : "unset",
    },
    {
      key: "deletion_mode",
      label: "Evidence deletion",
      value: d.evidenceDeletionMode,
    },
    {
      key: "hold_approval",
      label: "Hold approval required for deletion",
      value: d.requireLegalHoldApprovalForDeletion ? "Yes" : "No",
    },
    {
      key: "review_report",
      label: "Review required before report",
      value: d.requireReviewBeforeReport ? "Yes" : "No",
    },
    {
      key: "review_package",
      label: "Review required before package",
      value: d.requireReviewBeforePackage ? "Yes" : "No",
    },
    {
      key: "review_public",
      label: "Review required before public verify",
      value: d.requireReviewBeforePublicVerify ? "Yes" : "No",
    },
  ];
  return (
    <section className="cc-section" data-tab-body="policy">
      <header className="cc-section-header">
        <h2 className="cc-section-title">{expansionCopy.text("Policy")}</h2>
      </header>
      <Card variant="admin" padding="compact">
        <ul
          data-governance-policy-rows
          style={{ listStyle: "none", margin: 0, padding: 0 }}
        >
          {rows.map((r, idx) => (
            <li
              key={r.key}
              data-governance-policy-row={r.key}
              style={{
                display: "flex",
                alignItems: "baseline",
                justifyContent: "space-between",
                gap: 16,
                padding: "8px 0",
                borderTop:
                  idx === 0
                    ? undefined
                    : "1px solid var(--border-subtle, rgba(15,23,42,0.06))",
              }}
            >
              <span
                style={{ fontSize: 13, color: "var(--ink-secondary, #475569)" }}
              >
                {r.label}
              </span>
              <span
                style={{
                  fontSize: 13,
                  fontWeight: 600,
                  color: "var(--ink-primary, #0f172a)",
                }}
              >
                {r.value}
              </span>
            </li>
          ))}
        </ul>
      </Card>
      <div className="cc-section-foot">{expansionCopy.text("Source:")}{" "}
        <span data-governance-policy-source={d.source}>
          {d.source === "workspace_row"
            ? expansionCopy.text("workspace policy row")
            : expansionCopy.text("platform default")}
        </span>
        {isAdmin ? (
          <>
            {" · "}
            <Link href="/governance/policy">{expansionCopy.text("Edit policy")}</Link>
          </>
        ) : null}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Incidents tab
// ---------------------------------------------------------------------------

function IncidentsTab({ env }: { env: GovernanceControlPlaneEnvelope }) {
  const expansionCopy = useExpansionCopy();
  const i = env.sections.incidents;
  // STAGE 2 — gate ops/observability/runbooks deep-links on the canonical
  // capabilities required to USE those routes. Users without the
  // capability still see the incident list, just without the deep-link
  // that they could not reach anyway.
  const canRunbooks = useCan("RUNBOOKS_VIEW");
  // ADM-013 PHASE 1 — `useHealthDestination()` is the ONE authority for where
  // "check the health" goes for THIS actor. It returns the label with the href,
  // so a link can never name a scope it does not open, and null when the actor
  // holds neither authority — in which case no link is rendered at all.
  const healthDestination = useHealthDestination();
  const canOpsCenter = useCan("OPS_CENTER_VIEW");
  if (i.status === "unavailable") {
    return (
      <section className="cc-section" data-tab-body="incidents">
        <header className="cc-section-header">
          <h2 className="cc-section-title">{expansionCopy.text("Governance Incidents")}</h2>
        </header>
        <SectionNote status="unavailable" kind="incidents" />
      </section>
    );
  }
  if (i.items.length === 0) {
    return (
      <section className="cc-section" data-tab-body="incidents">
        <header className="cc-section-header">
          <h2 className="cc-section-title">{expansionCopy.text("Governance Incidents")}</h2>
        </header>
        <div className="cc-section-note">{expansionCopy.text("No open governance-tagged incidents.")}</div>
      </section>
    );
  }
  return (
    <section className="cc-section" data-tab-body="incidents">
      <header className="cc-section-header">
        <h2 className="cc-section-title">{expansionCopy.text("Governance Incidents · ")}{i.items.length}
        </h2>
      </header>
      <ul className="cc-incident-list" data-governance-incidents-list>
        {i.items.map((row) => (
          <li
            key={row.id}
            className="cc-incident-row"
            data-cc-incident-severity={row.severity}
            data-cc-incident-status={row.status}
          >
            <div className="cc-incident-row-main">
              <span className="cc-incident-title">{row.title}</span>
              <span
                className="cc-incident-meta"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 8,
                  flexWrap: "wrap",
                }}
              >
                <Badge tone={incidentSeverityTone(row.severity)} subtle dot>
                  {expansionCopy.text(identifierLabel(row.severity))}
                </Badge>
                <span>
                  {expansionCopy.text(identifierLabel(row.category))}{expansionCopy.text(" · ")}{expansionCopy.text(identifierLabel(row.status))}
                </span>
              </span>
            </div>
            <div className="cc-incident-summary">{row.safeSummary}</div>
            <div className="cc-incident-row-foot">
              {row.runbookSlug && canRunbooks && hasRunbook(row.runbookSlug) ? (
                <Link href={`/admin/platform/runbooks/${resolveRunbookSlug(row.runbookSlug)}`}>{expansionCopy.text("Runbook → ")}{row.runbookSlug}
                </Link>
              ) : row.runbookSlug && canRunbooks ? (
                // The slug names a condition with no runbook written for it.
                // Showing it as text keeps the identifier — which is what an
                // operator quotes when escalating — without promising a
                // document that does not exist.
                <span
                  style={{
                    fontSize: 12.5,
                    color: "var(--ink-muted, #94a3b8)",
                  }}
                  data-runbook-missing={row.runbookSlug}
                >{expansionCopy.text("Condition: ")}{row.runbookSlug}{expansionCopy.text(" (no runbook)")}</span>
              ) : !row.runbookSlug && healthDestination ? (
                <Link href={healthDestination.href}>
                  {healthDestination.label}
                </Link>
              ) : null}
              <time dateTime={row.lastSeenAtUtc}>{expansionCopy.text("Seen ")}{relTime(row.lastSeenAtUtc)}
              </time>
            </div>
          </li>
        ))}
      </ul>
      {canOpsCenter ? (
        <div className="cc-section-foot">{expansionCopy.text("Detailed platform health lives under")}{" "}
          <Link href="/operations">{expansionCopy.text("Operations Center")}</Link>{expansionCopy.text(".")}</div>
      ) : null}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Shared shells
// ---------------------------------------------------------------------------

function SectionNote({
  status,
  kind,
}: {
  status: SectionStatus;
  kind: string;
}) {
  if (status === "ok") return null;
  const copy =
    status === "degraded"
      ? "This section returned partial data."
      : status === "unavailable"
        ? "This section is temporarily unavailable. Retry shortly."
        : "Not applicable for this workspace.";
  return (
    <div
      className="cc-section-note"
      data-cc-section-status={status}
      data-cc-section-kind={kind}
    >
      {copy}
    </div>
  );
}

function ShellLoading() {
  const expansionCopy = useExpansionCopy();
  return (
    <div className="cc-page" data-governance-loading>
      <header className="cc-page-header">
        <div>
          <div className="cc-kicker">{expansionCopy.text("Compliance · Preservation · Retention")}</div>
          <h1 className="cc-title">{expansionCopy.text("Loading governance…")}</h1>
        </div>
      </header>
      <section className="cc-section">
        <div className="cc-skeleton" />
      </section>
    </div>
  );
}

// CR1.6 — `ShellNoWorkspace` removed. The canonical no-team
// rendering path is the in-component `CapabilityDegradedPanel`
// (GOVERNANCE_VIEW) for personal users; PageRouteGate handles
// truly missing workspace state at route entry.

function ShellAuthError({
  code,
}: {
  code: "auth_required" | "permission_denied";
}) {
  const expansionCopy = useExpansionCopy();
  return (
    <div className="cc-page" data-governance-auth-error={code}>
      <header className="cc-page-header">
        <div>
          <div className="cc-kicker">{expansionCopy.text("Compliance · Preservation · Retention")}</div>
          <h1 className="cc-title">
            {code === "auth_required" ? expansionCopy.text("Sign in required") : expansionCopy.text("Permission required")}
          </h1>
        </div>
      </header>
    </div>
  );
}

function ShellUnavailable({ message }: { message: string }) {
  const expansionCopy = useExpansionCopy();
  return (
    <div className="cc-page" data-governance-unavailable>
      <header className="cc-page-header">
        <div>
          <div className="cc-kicker">{expansionCopy.text("Compliance · Preservation · Retention")}</div>
          <h1 className="cc-title">{expansionCopy.text("Temporarily unavailable")}</h1>
          <p className="cc-subtitle">{expansionCopy.text(message)}</p>
        </div>
      </header>
    </div>
  );
}

/**
 * Map a free-form incident severity string onto the shared Badge tone
 * vocabulary. Defensive + honest: unknown severities fall back to the
 * neutral tone rather than inventing an alarming colour. Never changes
 * the underlying `data-cc-incident-severity` value.
 */
function incidentSeverityTone(
  severity: string,
): "risk" | "pending" | "info" | "neutral" {
  const s = severity.toLowerCase();
  if (s.includes("critical") || s.includes("high") || s.includes("sev1"))
    return "risk";
  if (s.includes("medium") || s.includes("warn") || s.includes("sev2"))
    return "pending";
  if (s.includes("low") || s.includes("info") || s.includes("sev3"))
    return "info";
  return "neutral";
}

function relTime(iso: string): string {
  const t = new Date(iso).getTime();
  const diff = Date.now() - t;
  if (Math.abs(diff) < 60_000) return "just now";
  const minutes = Math.floor(Math.abs(diff) / 60_000);
  if (minutes < 60) return `${minutes}m${diff < 0 ? " from now" : " ago"}`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h${diff < 0 ? " from now" : " ago"}`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d${diff < 0 ? " from now" : " ago"}`;
  return new Date(iso).toISOString().slice(0, 10);
}
