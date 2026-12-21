"use client";
import {useAdvancedCopy as useExpansionCopy} from "../../../../../lib/advanced-copy/use-advanced-copy";

/**
 * Phase 4A Enterprise Closure — Access Review per-item decision UI.
 *
 * Lists every AccessReviewItem in a campaign and lets a delegated
 * admin record APPROVED / REVOKED / ESCALATED. Decisions are
 * append-only on the server; REVOKED additionally triggers grant
 * revocation in the propagation engine.
 *
 * Hard rules:
 *   * Bounded decision vocabulary (PENDING / APPROVED / REVOKED /
 *     ESCALATED) — matches `AccessReviewItemDecision`.
 *   * Every refusal is surfaced inline: a 403 PERMISSION_REQUIRED says what
 *     is missing, the rest say why the decision or the read was refused, so
 *     a refused click never looks like nothing happened and a refused read
 *     never looks like an empty campaign.
 *   * Subject user id truncated to 8 chars for screen density;
 *     the full id is on the row's data-* anchor for tests + dev tools.
 */

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";

import type {
  AccessReviewItemDecision,
  AccessReviewItemProjection,
} from "@proovra/shared";

import { PageRouteGate } from "../../../../../components/navigation/PageRouteGate";
import { PageShell, PageHeader } from "../../../../../components/ui/PageShell";
import { Card } from "../../../../../components/ui/Card";
import { Button } from "../../../../../components/ui/Button";
import { Badge, type BadgeTone } from "../../../../../components/ui/Badge";
import { DataTable, type DataTableColumn } from "../../../../../components/ui/DataTable";
import { EmptyState } from "../../../../../components/ui/EmptyState";
import { apiFetch } from "../../../../../lib/api";
import { useWorkspacePermissionAccess } from "../../../../../components/governance/governance-action-state";
import { StepUpModal, isStepUpCancelled, useStepUpAction } from "../../../../../components/identity-security/StepUpModal";
import { useActiveSpaceId } from "../../../../../lib/platform-context/useTenantModel";
import { useConfirmAction } from "../../../../../components/ui/ConfirmActionModal";

// PRO-G2Z-02 (WS-ENT) - row actions follow the route's own permission (advisory mirror).
const ROLE_REFUSAL_NOTE = "Your role in this workspace does not include this governance action.";
import { toSafeUserError } from "../../../../../lib/feedback/toSafeUserError";
import { formatUserDateTime } from "../../../../../lib/date";
import { permissionRequiredDetail } from "../../../../../lib/labels/governanceReviewLabels";

type DenialState = {
  denial: string;
  message: string;
} | null;

export default function AccessReviewCampaignDetailPage() {
  return (
    <PageRouteGate routeId="workspace.governance_platform">
      <Shell />
    </PageRouteGate>
  );
}

function Shell() {
  const expansionCopy = useExpansionCopy();
  const params = useParams<{ campaignId: string }>();
  const campaignId = params?.campaignId ?? "";

  const [rows, setRows] = useState<ReadonlyArray<AccessReviewItemProjection>>(
    [],
  );
  const [busy, setBusy] = useState(false);
  const permissionAccess = useWorkspacePermissionAccess();
  const [denial, setDenial] = useState<DenialState>(null);
  const denied = denial !== null;

  const refresh = useCallback(async () => {
    if (!campaignId) return;
    setBusy(true);
    setDenial(null);
    try {
      const res = await apiFetch(
        `/v1/governance/access-reviews/campaigns/${campaignId}/items`,
        { method: "GET" },
      );
      setRows(
        (res?.items ?? []) as ReadonlyArray<AccessReviewItemProjection>,
      );
    } catch (err) {
      setRows([]);
      handleError(err, setDenial);
    } finally {
      setBusy(false);
    }
  }, [campaignId]);

  const stepUp = useStepUpAction({ teamId: useActiveSpaceId() });
  const { confirm } = useConfirmAction();
  const decide = useCallback(
    async (itemId: string, decision: AccessReviewItemDecision) => {
      // PRO-G2-17 — Revoke removes the member's grant: confirm first, and the
      // server asks for a step-up (answered through the step-up dialog).
      if (
        decision === "REVOKED" &&
        !(await confirm({
          title: expansionCopy.text("Revoke this access?"),
          description: expansionCopy.text("The member loses this grant immediately."),
          confirmLabel: expansionCopy.text("Revoke access"),
          tone: "danger",
          testId: "access-review-revoke",
        }))
      ) {
        return;
      }
      setBusy(true);
      setDenial(null);
      try {
        await stepUp.runStepUpAction(async (headers) =>
          apiFetch(
            `/v1/governance/access-reviews/items/${itemId}/decision`,
            {
              method: "POST",
              headers: { ...(headers ?? {}) },
              body: JSON.stringify({ decision }),
            },
          ),
        );
        await refresh();
      } catch (err) {
        if (isStepUpCancelled(err)) return;
        handleError(err, setDenial);
      } finally {
        setBusy(false);
      }
    },
    [refresh, stepUp, confirm, expansionCopy],
  );

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const columns: DataTableColumn<AccessReviewItemProjection>[] = [
    {
      key: "subject",
      header: expansionCopy.text("Subject"),
      render: (item) => (
        <span
          data-access-review-item-row={item.id}
          data-access-review-item-state={item.decision}
          data-access-review-item-subject={item.subjectUserId}
        >
          <code title={item.subjectUserId}>{item.subjectUserId.slice(0, 8)}</code>
        </span>
      ),
    },
    { key: "grant", header: expansionCopy.text("Grant"), render: (item) => <code>{item.grantRef}</code> },
    {
      key: "decision",
      header: expansionCopy.text("Decision"),
      render: (item) => <DecisionBadge decision={item.decision} />,
    },
    {
      key: "reviewed",
      header: expansionCopy.text("Reviewed"),
      render: (item) =>
        item.reviewedAtUtc ? formatUserDateTime(item.reviewedAtUtc) : "—",
    },
    {
      key: "decide",
      header: expansionCopy.text("Decide"),
      render: (item) => (
        <div
          style={{ display: "flex", gap: 6, flexWrap: "wrap" }}
          data-access-review-item-decide={item.id}
        >
          <Button
            variant="secondary"
            size="sm"
            disabled={busy || !permissionAccess.allows("governance.access_review.decide")}
            onClick={() => void decide(item.id, "APPROVED")}
            data-access-review-item-decision-button="APPROVED"
            disabledReason={!permissionAccess.allows("governance.access_review.decide") ? ROLE_REFUSAL_NOTE : undefined}
          >{expansionCopy.text("Approve")}</Button>
          <Button
            variant="destructive"
            size="sm"
            disabled={busy || !permissionAccess.allows("governance.access_review.decide")}
            onClick={() => void decide(item.id, "REVOKED")}
            data-access-review-item-decision-button="REVOKED"
            disabledReason={!permissionAccess.allows("governance.access_review.decide") ? ROLE_REFUSAL_NOTE : undefined}
          >{expansionCopy.text("Revoke")}</Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={busy || !permissionAccess.allows("governance.access_review.decide")}
            onClick={() => void decide(item.id, "ESCALATED")}
            data-access-review-item-decision-button="ESCALATED"
            disabledReason={!permissionAccess.allows("governance.access_review.decide") ? ROLE_REFUSAL_NOTE : undefined}
          >{expansionCopy.text("Escalate")}</Button>
        </div>
      ),
    },
  ];

  return (
    <PageShell
      data-access-review-items-page
      header={
        <PageHeader
          eyebrow={expansionCopy.text("Governance")}
          title={expansionCopy.text("Access Review · Items")}
          subtitle={expansionCopy.text("Per-item review decisions. Decisions are append-only. REVOKED additionally triggers grant revocation server-side.")}
          contextStrip={
            <span style={{ fontSize: 12 }}>
              <a href="/governance-platform/access-reviews" style={{ fontSize: 12 }}>{expansionCopy.text("← Back to Access Reviews")}</a>{" "}{expansionCopy.text("· ")}<code style={{ fontSize: 11 }}>{expansionCopy.text("campaign=")}{campaignId}</code>
            </span>
          }
          primaryAction={
            <Button
              variant="enterprise"
              data-access-review-items-refresh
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
      {denial ? (
        <Card
          variant="status"
          tone="risk"
          padding="compact"
          data-access-review-items-denial={denial.denial}
        >
          {denial.denial === "PERMISSION_REQUIRED" ? <strong>{expansionCopy.text("Permission required: ")}</strong> : null}
          {denial.message}
        </Card>
      ) : null}

      <div data-access-review-items-table hidden={denied && rows.length === 0}>
        <DataTable<AccessReviewItemProjection>
          ariaLabel={expansionCopy.text("Access review items")}
          columns={expansionCopy.columns(columns)}
          rows={rows as AccessReviewItemProjection[]}
          getRowId={(item) => item.id}
          loading={busy && rows.length === 0}
          emptyState={
            <EmptyState
              title={expansionCopy.text("No access-review items in this campaign")}
              purpose="Every access grant in scope for this campaign appears here for an approve / revoke / escalate decision."
            />
          }
        />
      </div>
      <StepUpModal control={stepUp} />
    </PageShell>
  );
}

function DecisionBadge({ decision }: { decision: AccessReviewItemDecision }) {
  const tone: Record<AccessReviewItemDecision, BadgeTone> = {
    PENDING: "neutral",
    APPROVED: "verified",
    REVOKED: "risk",
    ESCALATED: "pending",
  };
  return (
    <Badge tone={tone[decision]} data-access-review-item-decision-badge={decision}>
      {decision}
    </Badge>
  );
}

/** Why the API refused, in the reader's terms. */
const REFUSALS: Readonly<Record<string, string>> = {
  CAMPAIGN_NOT_FOUND: "This campaign does not exist in the current workspace.",
  CAMPAIGN_NOT_OPEN: "This campaign is not open, so it takes no decisions.",
  SELF_REVIEW_REFUSED: "You cannot decide your own access. Another reviewer has to decide this item.",
  GRANT_NOT_REVOCABLE: "This grant cannot be revoked from a review. Nothing was recorded.",
  GRANT_REVOKE_FAILED: "The grant could not be revoked, so the item stays pending.",
};

function handleError(err: unknown, setDenial: (v: DenialState) => void): void {
  const failure = err as { details?: Record<string, unknown> };
  const denial =
    failure?.details && typeof failure.details["denial"] === "string"
      ? (failure.details["denial"] as string)
      : "REFUSED";
  if (denial === "PERMISSION_REQUIRED") {
    setDenial({ denial, message: permissionRequiredDetail(readPermission(failure.details)) });
    return;
  }
  setDenial({
    denial,
    message:
      REFUSALS[denial] ??
      toSafeUserError(err, { message: "That could not be completed. Nothing was changed." }).message,
  });
}

function readPermission(details: Record<string, unknown> | undefined): string | null {
  return details && typeof details["permission"] === "string"
    ? (details["permission"] as string)
    : null;
}
