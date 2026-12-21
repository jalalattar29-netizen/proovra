"use client";
import {useAdvancedCopy as useExpansionCopy} from "../../../../lib/advanced-copy/use-advanced-copy";

import { useCallback, useEffect, useState } from "react";

import {
  ACCESS_REVIEW_CAMPAIGN_KINDS,
  type AccessReviewCampaignProjection,
  type AccessReviewItemProjection, identifierLabel } from "@proovra/shared";

import { PageRouteGate } from "../../../../components/navigation/PageRouteGate";
import { PageShell, PageHeader, PageSection } from "../../../../components/ui/PageShell";
import { Card } from "../../../../components/ui/Card";
import { Button } from "../../../../components/ui/Button";
import { Badge } from "../../../../components/ui/Badge";
import { DataTable, type DataTableColumn } from "../../../../components/ui/DataTable";
import { EmptyState } from "../../../../components/ui/EmptyState";
import { FilterBar } from "../../../../components/ui/FilterBar";
import { AccessReviewCampaignForm } from "../../../../components/governance/AccessReviewCampaignForm";
import { apiFetch } from "../../../../lib/api";
import { useWorkspacePermissionAccess } from "../../../../components/governance/governance-action-state";

// PRO-G2Z-02 (WS-ENT) - row actions follow the route's own permission (advisory mirror).
const ROLE_REFUSAL_NOTE = "Your role in this workspace does not include this governance action.";
import { formatUserDate } from "../../../../lib/date";
import { toSafeUserError } from "../../../../lib/feedback/toSafeUserError";
import { useTenantGuard } from "../../../../lib/platform-context";

/**
 * PHASE 12B CLUSTER 10 — bounded read-failure state. Replaces the prior
 * `catch { setRows([]) }` swallow, which rendered an authorization denial
 * and a genuinely empty campaign list identically — an operator could not
 * tell "you may not see this" from "there is nothing to see".
 */
type ReadFailure = { kind: "denied" | "error"; message: string };

function classifyReadFailure(err: unknown): ReadFailure {
  const e = err as { statusCode?: number };
  if (e?.statusCode === 403 || e?.statusCode === 404) {
    return {
      kind: "denied",
      message:
        "You do not have the governance permission required to read access reviews in the current workspace.",
    };
  }
  return {
    kind: "error",
    message: toSafeUserError(err, {
      message: "Unable to load access reviews.",
    }).message,
  };
}

/** Deterministic page sizes. The escalated listing caps at 500. */
const ESCALATED_PAGE_SIZES = [50, 100, 250, 500] as const;

export default function AccessReviewsPage() {
  return (
    <PageRouteGate routeId="workspace.governance_platform">
      <Shell />
    </PageRouteGate>
  );
}

function Shell() {
  const expansionCopy = useExpansionCopy();
  const [rows, setRows] = useState<ReadonlyArray<AccessReviewCampaignProjection>>([]);
  const [busy, setBusy] = useState(false);
  const permissionAccess = useWorkspacePermissionAccess();
  const [failure, setFailure] = useState<ReadFailure | null>(null);
  const [loaded, setLoaded] = useState(false);

  // PHASE 12B CLUSTER 10 — every read below captures the tenant generation
  // before awaiting and drops the response if the operator switched
  // workspace mid-flight.
  const { stamp, isStale } = useTenantGuard();

  // --- Escalated access-review items --------------------------------------
  const [escalated, setEscalated] = useState<
    ReadonlyArray<AccessReviewItemProjection> | null
  >(null);
  const [escalatedFailure, setEscalatedFailure] = useState<ReadFailure | null>(
    null,
  );
  const [escalatedLimit, setEscalatedLimit] = useState<number>(
    ESCALATED_PAGE_SIZES[0],
  );

  const refresh = useCallback(async () => {
    const captured = stamp();
    setBusy(true);
    setFailure(null);
    try {
      const res = await apiFetch("/v1/governance/access-reviews/campaigns", { method: "GET" });
      if (isStale(captured)) return;
      setRows((res?.campaigns ?? []) as ReadonlyArray<AccessReviewCampaignProjection>);
      setLoaded(true);
    } catch (err) {
      if (isStale(captured)) return;
      setRows([]);
      setLoaded(true);
      setFailure(classifyReadFailure(err));
    } finally {
      if (!isStale(captured)) setBusy(false);
    }
  }, [stamp, isStale]);

  const loadEscalated = useCallback(async () => {
    const captured = stamp();
    setEscalated(null);
    setEscalatedFailure(null);
    try {
      const res: { items: ReadonlyArray<AccessReviewItemProjection> } =
        await apiFetch(
          `/v1/governance/access-reviews/escalated?limit=${escalatedLimit}`,
          { method: "GET" },
        );
      if (isStale(captured)) return;
      setEscalated(res.items ?? []);
    } catch (err) {
      if (isStale(captured)) return;
      setEscalated([]);
      setEscalatedFailure(classifyReadFailure(err));
    }
  }, [escalatedLimit, stamp, isStale]);

  const openCampaign = useCallback(async (id: string) => {
    setBusy(true);
    setFailure(null);
    try {
      await apiFetch(`/v1/governance/access-reviews/campaigns/${id}/open`, { method: "POST" });
      await refresh();
      await loadEscalated();
    } catch (err) {
      setFailure(classifyReadFailure(err));
    } finally {
      setBusy(false);
    }
  }, [refresh, loadEscalated]);

  const closeCampaign = useCallback(async (id: string) => {
    setBusy(true);
    setFailure(null);
    try {
      await apiFetch(`/v1/governance/access-reviews/campaigns/${id}/close`, { method: "POST" });
      await refresh();
      await loadEscalated();
    } catch (err) {
      setFailure(classifyReadFailure(err));
    } finally {
      setBusy(false);
    }
  }, [refresh, loadEscalated]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    void loadEscalated();
  }, [loadEscalated]);

  const columns: DataTableColumn<AccessReviewCampaignProjection>[] = [
    {
      key: "name",
      header: expansionCopy.text("Name"),
      render: (c) => (
        <span
          data-access-review-campaign-row={c.id}
          data-access-review-campaign-state={c.state}
          data-access-review-campaign-kind={c.kind}
        >
          {c.name}
        </span>
      ),
    },
    { key: "kind", header: expansionCopy.text("Kind"), render: (c) => <span>{expansionCopy.text(identifierLabel(c.kind))}</span> },
    { key: "state", header: expansionCopy.text("State"), render: (c) => <Badge tone="governance">{expansionCopy.text(identifierLabel(c.state))}</Badge> },
    {
      key: "scheduled",
      header: expansionCopy.text("Scheduled"),
      render: (c) => `${formatUserDate(c.scheduledStartUtc)} → ${formatUserDate(c.scheduledEndUtc)}`,
    },
    { key: "totalItems", header: expansionCopy.text("Total"), render: (c) => c.totalItems },
    { key: "pendingItems", header: expansionCopy.text("Pending"), render: (c) => c.pendingItems },
    { key: "approvedItems", header: expansionCopy.text("Approved"), render: (c) => c.approvedItems },
    { key: "revokedItems", header: expansionCopy.text("Revoked"), render: (c) => c.revokedItems },
    { key: "escalatedItems", header: expansionCopy.text("Escalated"), render: (c) => c.escalatedItems },
  ];

  // PHASE 12B CLUSTER 10 — escalated-item columns. `grantRef` is the bounded
  // reference the campaign recorded (e.g. `delegated_admin:<id>`); `notes` is
  // the reviewer's own operator-readable note. Nothing here carries
  // privileged legal reasoning, and the queue is read-only — re-deciding an
  // escalated item happens on the campaign it belongs to.
  const escalatedColumns: DataTableColumn<AccessReviewItemProjection>[] = [
    {
      key: "subject",
      header: expansionCopy.text("Subject"),
      render: (i) => (
        <code data-escalated-item-row={i.id}>{i.subjectUserId.slice(0, 8)}{expansionCopy.text("…")}</code>
      ),
    },
    { key: "grantRef", header: expansionCopy.text("Grant"), render: (i) => <code>{i.grantRef}</code> },
    {
      key: "campaign",
      header: expansionCopy.text("Campaign"),
      render: (i) => <code>{i.campaignId.slice(0, 8)}{expansionCopy.text("…")}</code>,
    },
    {
      key: "decision",
      header: expansionCopy.text("Decision"),
      render: (i) => <Badge tone="risk">{expansionCopy.text(identifierLabel(i.decision))}</Badge>,
    },
    {
      key: "reviewer",
      header: expansionCopy.text("Reviewer"),
      render: (i) =>
        i.reviewerUserId ? (
          <code>{i.reviewerUserId.slice(0, 8)}{expansionCopy.text("…")}</code>
        ) : (
          <span style={mutedStyle}>{expansionCopy.text("—")}</span>
        ),
    },
    {
      key: "reviewedAt",
      header: expansionCopy.text("Escalated"),
      render: (i) =>
        i.reviewedAtUtc ? (
          formatUserDate(i.reviewedAtUtc)
        ) : (
          <span style={mutedStyle}>{expansionCopy.text("—")}</span>
        ),
    },
    {
      key: "notes",
      header: expansionCopy.text("Note"),
      render: (i) =>
        i.notes ? (
          <span style={{ fontSize: 12 }}>{i.notes}</span>
        ) : (
          <span style={mutedStyle}>{expansionCopy.text("—")}</span>
        ),
    },
  ];

  return (
    <PageShell
      data-access-reviews-page
      header={
        <PageHeader
          eyebrow={expansionCopy.text("Governance")}
          title={expansionCopy.text("Access Reviews")}
          subtitle={expansionCopy.text(`Campaign kinds: ${ACCESS_REVIEW_CAMPAIGN_KINDS.join(", ")}. Decisions are append-only.`)}
          contextStrip={
            <a href="/governance-platform" style={{ fontSize: 12 }}>{expansionCopy.text("← Back to Governance Platform")}</a>
          }
          primaryAction={
            <Button
              variant="enterprise"
              data-access-reviews-refresh
              disabled={busy}
              loading={busy}
              onClick={() => void refresh()}
            >
              {busy ? expansionCopy.text("Loading…") : expansionCopy.text("Refresh")}
            </Button>
          }
        />
      }
    >
      {failure ? (
        <Card
          variant="status"
          tone="risk"
          padding="compact"
          data-access-reviews-failure={failure.kind}
        >
          {failure.message}
        </Card>
      ) : null}

      {/* PHASE 13 — POST /v1/governance/access-reviews/campaigns. `createCampaign`
          had one caller (the route) and no worker writes accessReviewCampaign,
          so the empty state below could never be escaped from the product. */}
      <AccessReviewCampaignForm
        onCreated={async () => {
          await refresh();
          await loadEscalated();
        }}
      />

      <div data-access-reviews-campaigns-table>
        <DataTable<AccessReviewCampaignProjection>
          ariaLabel={expansionCopy.text("Access review campaigns")}
          columns={expansionCopy.columns(columns)}
          rows={rows as AccessReviewCampaignProjection[]}
          getRowId={(c) => c.id}
          loading={!loaded}
          emptyState={
            <EmptyState
              title={expansionCopy.text("No access-review campaigns")}
              purpose="Recurring and ad-hoc access-review campaigns for this organization appear here once they are scheduled."
            />
          }
          rowActions={(c) =>
            c.state === "DRAFT" ? (
              <Button
                variant="secondary"
                size="sm"
                data-access-review-campaign-open={c.id}
                disabled={!permissionAccess.allows("governance.access_review.campaign.manage")}
                disabledReason={!permissionAccess.allows("governance.access_review.campaign.manage") ? ROLE_REFUSAL_NOTE : undefined}
                onClick={() => void openCampaign(c.id)}
              >{expansionCopy.text("Open")}</Button>
            ) : c.state === "OPEN" ? (
              <Button
                variant="secondary"
                size="sm"
                data-access-review-campaign-close={c.id}
                disabled={!permissionAccess.allows("governance.access_review.campaign.manage")}
                disabledReason={!permissionAccess.allows("governance.access_review.campaign.manage") ? ROLE_REFUSAL_NOTE : undefined}
                onClick={() => void closeCampaign(c.id)}
              >{expansionCopy.text("Close")}</Button>
            ) : (
              <span>{expansionCopy.text("—")}</span>
            )
          }
        />
      </div>

      {/* PHASE 12B CLUSTER 10 — escalated items triage queue. Items a
          reviewer could not decide, newest escalation first. Read-only:
          the decision itself is recorded on the owning campaign. */}
      <PageSection
        title={expansionCopy.text("Escalated items")}
        action={
          <FilterBar>
            <FilterBar.Select
              label={expansionCopy.text("Page size")}
              showLabel
              value={String(escalatedLimit)}
              onChange={(v) => setEscalatedLimit(Number(v))}
              options={ESCALATED_PAGE_SIZES.map((n) => ({
                value: String(n),
                label: `${n} rows`,
              }))}
            />
          </FilterBar>
        }
      >
        <p style={{ ...mutedStyle, marginTop: 0 }}>{expansionCopy.text("Every access-review item currently flagged ESCALATED across all campaigns in this organization. An escalation means the reviewer declined to approve or revoke the grant themselves and handed it to a governance owner.")}</p>
        {escalatedFailure ? (
          <Card
            variant="status"
            tone="risk"
            padding="compact"
            data-escalated-items-failure={escalatedFailure.kind}
          >
            {escalatedFailure.message}
          </Card>
        ) : (
          <div data-escalated-items-table>
            <DataTable<AccessReviewItemProjection>
              ariaLabel={expansionCopy.text("Escalated access-review items")}
              columns={expansionCopy.columns(escalatedColumns)}
              rows={(escalated ?? []) as AccessReviewItemProjection[]}
              getRowId={(i) => i.id}
              loading={!escalated}
              emptyState={
                <EmptyState
                  title={expansionCopy.text("No escalated items")}
                  purpose="No access-review item is awaiting a governance owner's decision."
                />
              }
            />
          </div>
        )}
      </PageSection>
    </PageShell>
  );
}

const mutedStyle: React.CSSProperties = { fontSize: 12, color: "#64748b" };
