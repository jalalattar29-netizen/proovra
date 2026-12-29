"use client";
import { filterOptionLabel } from "../../../../lib/filter-option-copy";
import {useClosureCopy} from "../../../../lib/closure-copy/use-closure-copy";
import { useEvidenceCopy as useExpansionCopy } from "../../../../lib/evidence-copy/use-evidence-copy";

import { AppListbox } from "../../../../components/app-primitives/AppListbox";
import { useCallback, useEffect, useState } from "react";

import {
  identifierLabel,
  type DestructionCertificateProjection,
  type DestructionRequestProjection,
} from "@proovra/shared";

import { PageRouteGate } from "../../../../components/navigation/PageRouteGate";
import { PageShell, PageHeader, PageSection } from "../../../../components/ui/PageShell";
import { Card } from "../../../../components/ui/Card";
import { Button } from "../../../../components/ui/Button";
import { DataTable, type DataTableColumn } from "../../../../components/ui/DataTable";
import { EmptyState } from "../../../../components/ui/EmptyState";
import { statusBadgeStyle } from "../../../../components/ui/StatusBadge";
import { RecordPicker } from "../../../../components/governance/RecordPicker";
import {
  StepUpModal,
  useStepUpAction,
} from "../../../../components/identity-security/StepUpModal";
import { apiFetch } from "../../../../lib/api";
import { useTeamId } from "../../../../lib/platform-context";
import { formatUserDate } from "../../../../lib/date";
import {
  DenialBanner,
  LifecycleSectionBoundary,
  resolveLifecycleError,
  type LifecycleDenial,
} from "../_shared";

/**
 * GOV-008 — the API's own shape. This page was written against a different
 * contract: it read evidenceId, updatedAtUtc and certificateUrl, none of which
 * exist, and offered Approve for a PENDING state the API never returns.
 */
type DestructionRequest = DestructionRequestProjection;
type Approver = { userId: string; label: string };

function certificateSummary(certificate: DestructionCertificateProjection): string {
  const records = certificate.evidenceCount === 1 ? "1 record" : `${certificate.evidenceCount} records`;
  return `${records} verified destroyed · ${certificate.certificateHash.slice(0, 16)}…`;
}

/**
 * PV-STATE-001 — ONE resolver for every refusal on this page: the segment's
 * shared `resolveLifecycleError` (product-language banner, every status),
 * replacing a private copy that recognised two 403 shapes and silently
 * dropped everything else — so any other failure left the page looking empty.
 */
function applyDenial(err: unknown, setDenial: (v: LifecycleDenial | null) => void): void {
  setDenial(resolveLifecycleError(err));
}

export default function DestructionPage() {
  const expansionCopy = useExpansionCopy();
  return (
    <PageRouteGate routeId="workspace.evidence_lifecycle">
      <LifecycleSectionBoundary label={expansionCopy.text("Destruction Governance")}>
        <Shell />
      </LifecycleSectionBoundary>
    </PageRouteGate>
  );
}

function safeDate(input: string | null | undefined): string {
  if (!input) return "—";
  const d = new Date(input);
  return Number.isNaN(d.getTime()) ? "—" : formatUserDate(input);
}

function Shell() {
  const closureCopy = useClosureCopy();
  const expansionCopy = useExpansionCopy();
  const [requests, setRequests] = useState<DestructionRequest[]>([]);
  const [busy, setBusy] = useState(false);
  const [denial, setDenial] = useState<LifecycleDenial | null>(null);
  // PV-STATE-001 — the queue could not be read. Distinct from "no requests":
  // while set, the table (and its "No destruction requests pending" claim) is
  // not rendered at all.
  const [readFailed, setReadFailed] = useState(false);

  // Create form state
  const [evidenceId, setEvidenceId] = useState("");
  const [reason, setReason] = useState("");
  const [approverUserId, setApproverUserId] = useState("");
  const [approvers, setApprovers] = useState<Approver[] | null>(null);
  const [creating, setCreating] = useState(false);
  const teamId = useTeamId();
  const stepUp = useStepUpAction({ teamId });

  const refresh = useCallback(async () => {
    setBusy(true);
    setDenial(null);
    setReadFailed(false);
    try {
      const res = (await apiFetch("/v1/lifecycle/destruction/requests", {
        method: "GET",
      })) as { requests?: DestructionRequest[] } | null;
      setRequests((res?.requests ?? []) as DestructionRequest[]);
      // Only someone who can request needs this list, so its refusal is not a
      // refusal of the page: the form simply cannot offer anyone.
      const eligible = (await apiFetch("/v1/lifecycle/destruction/eligible-approvers", {
        method: "GET",
      }).catch(() => null)) as { approvers?: Approver[] } | null;
      setApprovers(eligible?.approvers ?? null);
    } catch (err) {
      setRequests([]);
      setReadFailed(true);
      applyDenial(err, setDenial);
    } finally {
      setBusy(false);
    }
  }, []);

  const create = useCallback(async () => {
    setCreating(true);
    setDenial(null);
    try {
      await apiFetch("/v1/lifecycle/destruction/requests", {
        method: "POST",
        body: JSON.stringify({
          evidenceIds: [evidenceId],
          reason: reason.trim(),
          requiredApproverUserIds: [approverUserId],
        }),
      });
      setEvidenceId("");
      setReason("");
      setApproverUserId("");
      await refresh();
    } catch (err) {
      applyDenial(err, setDenial);
    } finally {
      setCreating(false);
    }
  }, [evidenceId, reason, approverUserId, refresh]);

  const doAction = useCallback(
    async (id: string, action: "approve" | "reject" | "execute") => {
      setDenial(null);
      try {
        const send = (headers?: Record<string, string>) =>
          apiFetch(`/v1/lifecycle/destruction/requests/${id}/${action}`, {
            method: "POST",
            headers: { "Content-Type": "application/json", ...(headers ?? {}) },
            body: JSON.stringify(action === "reject" ? { reason: "Rejected by the approver." } : {}),
          });
        // Approving and executing take a fresh factor (SEC-03).
        await (action === "reject" ? send() : stepUp.runStepUpAction(send));
        await refresh();
      } catch (err) {
        if ((err as { code?: string })?.code === "STEP_UP_CANCEL") return;
        applyDenial(err, setDenial);
      }
    },
    [refresh, stepUp],
  );

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const columns: DataTableColumn<DestructionRequest>[] = [
    {
      key: "records",
      header: closureCopy.text("Records"),
      render: (r) => (
        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-destruction-request-row={r.id}>
          {expansionCopy.text(r.evidenceIds.length === 1 ? "1 record" : `${r.evidenceIds.length} records`)}
        </span>
      ),
    },
    {
      key: "state",
      header: closureCopy.text("State"),
      render: (r) => (
        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-destruction-state={r.state} style={statusBadgeStyle(r.state)}>
          {expansionCopy.text(identifierLabel(r.state))}
        </span>
      ),
    },
    { key: "reason", header: closureCopy.text("Reason"), render: (r) => r.reason ?? "—" },
    { key: "created", header: closureCopy.text("Created"), render: (r) => safeDate(r.createdAt) },
    {
      key: "certificate",
      header: closureCopy.text("Certificate"),
      render: (r) => (r.certificate ? certificateSummary(r.certificate) : "—"),
    },
  ];

  return (
    <PageShell
      data-destruction-page
      header={
        <PageHeader
          eyebrow={expansionCopy.text("Evidence Lifecycle")}
          title={expansionCopy.text("Destruction Requests")}
          subtitle={closureCopy.text("Request, approve, and execute the permanent destruction of evidence under governance controls.")}
          primaryAction={
            <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              variant="primary"
              loading={busy}
              disabled={busy}
              onClick={() => void refresh()}
            >
              {expansionCopy.text(busy ? "Loading…" : "Refresh")}
            </Button>
          }
          contextStrip={
            <a data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} href="/evidence-lifecycle" style={{ fontSize: 12 }}>{expansionCopy.text("← Back to Evidence Lifecycle")}</a>
          }
        />
      }
    >
      {expansionCopy.text(denial ? <DenialBanner denial={denial} /> : null)}

      {/* Create form */}
      <Card variant="admin" title={expansionCopy.text("Create Destruction Request")}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
          <RecordPicker
            kind="evidence"
            evidenceScope="trash"
            label={expansionCopy.text("Record in the trash")}
            value={evidenceId}
            onChange={setEvidenceId}
          />
          <label data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={labelStyle}>{expansionCopy.text("Reason")}<input
              style={inputStyle}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={expansionCopy.text("Why this record should be destroyed")}
            />
          </label>
          <label data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={labelStyle}>{expansionCopy.text("Approver")}<AppListbox
              value={approverUserId}
              options={[
                { value: "", label: filterOptionLabel("Choose a second person", expansionCopy.locale) },
                ...(approvers ?? []).map((a) => ({ value: a.userId, label: a.label })),
              ]}
              onChange={(next) => setApproverUserId(next)}
            />
          </label>
          <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            type="button"
            variant="primary"
            loading={creating}
            disabled={creating || !evidenceId || !reason.trim() || !approverUserId}
            disabledReason={
              !evidenceId
                ? closureCopy.text("Choose the record to destroy.")
                : !reason.trim()
                  ? closureCopy.text("Say why this record should be destroyed.")
                  : !approverUserId
                    ? approvers && approvers.length === 0
                      ? closureCopy.text("Nobody else in this workspace can approve destruction. Grant that to a second person first.")
                      : closureCopy.text("Choose who approves this. It cannot be you.")
                    : undefined
            }
            onClick={() => void create()}
          >
            {expansionCopy.text(creating ? "Creating…" : "Create Request")}
          </Button>
        </div>
      </Card>

      <PageSection title={expansionCopy.text("Destruction requests")}>
        {expansionCopy.text(readFailed ? (
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-destruction-queue-unreadable style={{ margin: 0, fontSize: 13, color: "#475569" }}>{expansionCopy.text("The destruction queue could not be read. This is not an empty queue — requests may be waiting that this page cannot show.")}</p>
        ) : (
        <DataTable<DestructionRequest>
          ariaLabel={expansionCopy.text("Destruction requests")}
          columns={closureCopy.columns(columns)}
          rows={requests}
          getRowId={(r) => r.id}
          rowActions={(r) => (
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ display: "flex", gap: 4, flexWrap: "wrap", justifyContent: "flex-end" }}>
              {expansionCopy.text(r.state === "REQUESTED" && (
                <>
                  <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => void doAction(r.id, "approve")}
                  >{expansionCopy.text("Approve")}</Button>
                  <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                    type="button"
                    variant="destructive"
                    size="sm"
                    onClick={() => void doAction(r.id, "reject")}
                  >{expansionCopy.text("Reject")}</Button>
                </>
              ))}
              {expansionCopy.text((r.state === "APPROVED" || r.state === "FAILED") && (
                <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                  type="button"
                  variant="destructive"
                  size="sm"
                  onClick={() => void doAction(r.id, "execute")}
                >
                  {expansionCopy.text(r.state === "FAILED" ? "Execute again" : "Execute")}
                </Button>
              ))}
            </span>
          )}
          emptyState={
            <EmptyState
              title={expansionCopy.text("No destruction requests pending")}
              purpose="Create a destruction request above to route evidence through the approval and certified-destruction workflow."
            />
          }
        />
        ))}
      </PageSection>
      <StepUpModal control={stepUp} />
    </PageShell>
  );
}

const labelStyle = { display: "flex", flexDirection: "column" as const, gap: 2, fontSize: 11, fontWeight: 600 };
const inputStyle = {
  fontSize: 12,
  padding: "4px 6px",
  border: "1px solid #cbd5e1",
  borderRadius: 6,
  background: "#fff",
  minWidth: 140,
} as const;
