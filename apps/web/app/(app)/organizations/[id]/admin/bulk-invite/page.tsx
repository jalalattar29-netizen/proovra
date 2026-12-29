"use client";
import { controlText } from "../../../../../../lib/customer-control-labels";
import { filterOptionLabel } from "../../../../../../lib/filter-option-copy";
import {useCollaborationCopy as useExpansionCopy} from "../../../../../../lib/collaboration-copy/use-collaboration-copy";

/**
 * Phase 8 Enterprise Production Readiness — SCOPE A (Bulk Invite) +
 * SCOPE B (CSV Import). Org admin / Bulk invite tab.
 *
 * Paste emails OR upload a CSV, pick a default role, PREVIEW (dry-run
 * against /validate — creates nothing) to see per-row outcomes + a seat
 * preview, then SEND INVITES (execute) with a truthful partial-success
 * summary. "Resend failed" re-sends the batch's still-pending invites.
 *
 * Backend (services/api/src/routes/organizations-bulk-invite.routes.ts):
 *   POST /v1/orgs/:id/invites/bulk/validate   — dry run.
 *   POST /v1/orgs/:id/invites/bulk            — execute.
 *   POST /v1/orgs/:id/invites/bulk/resend     — resend pending in a batch.
 *   GET  /v1/orgs/:id/invites/csv-template    — CSV template download.
 *   POST /v1/orgs/:id/invites/csv             — CSV parse → dry-run/execute.
 *
 * Bulk invite creates org membership/role state plus, when one is chosen, the
 * same explicit workspace assignment a single invite carries. Gating: backend enforces ORG_ADMIN+; the web surface is
 * ENTERPRISE-tier (/organizations path prefix) and org-membership gated by
 * the admin shell + PageRouteGate.
 *
 * Constitutional checks satisfied:
 *   - Wrapped in <PageRouteGate routeId="account.organization_admin_bulk_invite">.
 *   - toSafeUserError / notifyApiError is the ONLY error-display path.
 *   - Shared design system (PageSection / DataTable + Card / Button / Badge).
 *   - Strong TypeScript types throughout.
 */

import { identifierLabel } from "@proovra/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "next/navigation";

import { PageRouteGate } from "../../../../../../components/navigation/PageRouteGate";
import { apiFetch } from "../../../../../../lib/api";
import { toSafeUserError } from "../../../../../../lib/feedback/toSafeUserError";
import { notifyApiError } from "../../../../../../lib/feedback/notify";
import { useToast } from "../../../../../../components/ui";
import { PageSection, DataTable } from "../../../../../../components/ui";
import type { DataTableColumn } from "../../../../../../components/ui";
import { Card } from "../../../../../../components/ui/Card";
import { AppListbox } from "../../../../../../components/app-primitives/AppListbox";
import { Badge } from "../../../../../../components/ui/Badge";
import { Button } from "../../../../../../components/ui/Button";
import { EmptyState } from "../../../../../../components/ui/EmptyState";
import {
  ALL_ORG_ROLES,
  ORG_ROLE_LABEL,
  type OrgRole,
} from "../_lib/orgRoles";
import {
  StepUpVerify,
  extractStepUp,
  type StepUpMethods,
  type StepUpProof,
} from "../../../../security-center/components/PersonalSecuritySections";

// ---------------------------------------------------------------------------
// Wire types — mirror organizations-bulk-invite.routes.ts.
// ---------------------------------------------------------------------------

type SeatPreview = {
  used: number;
  included: number;
  afterInvite: number;
  hasSeatCap: boolean;
};

type TruncationNote = {
  received: number;
  accepted: number;
  note: string;
} | null;

type ValidateRow = {
  line: number | null;
  email: string;
  role: OrgRole;
  outcome: string;
  reason: string | null;
};

type ExecuteRow = ValidateRow & { inviteId: string | null };

type ValidateResponse = {
  organizationId: string;
  dryRun: true;
  summary: Record<string, number>;
  seatPreview: SeatPreview;
  truncated: TruncationNote;
  rows: ValidateRow[];
};

type ExecuteResponse = {
  organizationId: string;
  batchId: string;
  dryRun: false;
  summary: Record<string, number>;
  seatPreview: SeatPreview;
  truncated: TruncationNote;
  rows: ExecuteRow[];
};

type ResendResponse = {
  organizationId: string;
  batchId: string | null;
  summary: Record<string, number>;
  rows: Array<{ inviteId: string; outcome: string; reason: string | null }>;
};

// ---------------------------------------------------------------------------
// Outcome → badge tone (honest colouring: green invite, red hard-fail,
// amber policy/seat, neutral duplicate/skip).
// ---------------------------------------------------------------------------
function outcomeTone(
  outcome: string,
): "verified" | "risk" | "pending" | "neutral" {
  switch (outcome) {
    case "WOULD_INVITE":
    case "INVITED":
    case "RESENT":
      return "verified";
    case "INVALID_EMAIL":
    case "FAILED":
      return "risk";
    case "ROLE_TOO_HIGH":
    case "DOMAIN_NOT_ALLOWED":
    case "SEAT_LIMIT_EXCEEDED":
      return "pending";
    default:
      return "neutral";
  }
}

// ---------------------------------------------------------------------------
// Parse a pasted textarea into {email, role?} rows. One entry per line;
// `email,role` or `email role` tolerated. Role validation happens server-side.
// ---------------------------------------------------------------------------
function parsePasted(text: string): Array<{ email: string; role?: string }> {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .map((line) => {
      const parts = line.split(/[,\s]+/).filter(Boolean);
      return { email: parts[0] ?? "", role: parts[1] };
    })
    .filter((r) => r.email.length > 0);
}

const inputStyle = {
  display: "block",
  width: "100%",
  minHeight: 40,
  padding: "0 12px",
  fontSize: 13.5,
  color: "var(--ink-primary, #0f172a)",
  background: "var(--surface-card, #ffffff)",
  border: "1px solid var(--border-default, rgba(15,23,42,0.09))",
  borderRadius: "var(--radius-md, 8px)",
  outline: "none",
} as const;

const subtleText = { fontSize: 12.5, color: "var(--ink-muted, #94a3b8)" } as const;

type OrgWorkspace = { workspaceId: string; name: string; isPersonal: boolean };
type WorkspaceRole = "ADMIN" | "MEMBER" | "VIEWER";
const NO_WORKSPACE = "none";
const WORKSPACE_ROLES: Array<{ value: WorkspaceRole; label: string }> = [
  { value: "ADMIN", label: "Admin" },
  { value: "MEMBER", label: "Member" },
  { value: "VIEWER", label: "Viewer" },
];

export default function OrganizationAdminBulkInvitePage() {
  return (
    // PRO-T2-08 — gated like the sibling admin leaves (membership; the server
    // decides by organization role), not by the active workspace's plan.
    <PageRouteGate routeId="account.organization-detail">
      <BulkInviteTab />
    </PageRouteGate>
  );
}

function BulkInviteTab() {
  const expansionCopy = useExpansionCopy();
 const collaborationDisplayLocale = expansionCopy.locale;
  const params = useParams<{ id: string }>();
  const orgId = params?.id ?? "";
  const { addToast } = useToast();
  const fileRef = useRef<HTMLInputElement | null>(null);

  const [pasted, setPasted] = useState("");
  const [csvText, setCsvText] = useState<string | null>(null);
  const [csvName, setCsvName] = useState<string | null>(null);
  const [defaultRole, setDefaultRole] = useState<OrgRole>("ORG_MEMBER");
  // The workspace every row of the batch is given, as on the single invite.
  const [workspaces, setWorkspaces] = useState<OrgWorkspace[] | null>(null);
  const [workspaceId, setWorkspaceId] = useState<string>(NO_WORKSPACE);
  const [workspaceRole, setWorkspaceRole] = useState<WorkspaceRole>("MEMBER");

  useEffect(() => {
    if (!orgId) return;
    let cancelled = false;
    (async () => {
      try {
        const res = (await apiFetch(`/v1/orgs/${orgId}/workspaces`)) as { workspaces: OrgWorkspace[] };
        if (cancelled) return;
        const usable = res.workspaces.filter((w) => !w.isPersonal);
        setWorkspaces(usable);
        if (usable.length === 1) setWorkspaceId(usable[0]!.workspaceId);
      } catch {
        // No list means no choice here: the batch stays governance-only, and says so.
        if (!cancelled) setWorkspaces([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [orgId]);

  const [busy, setBusy] = useState<"preview" | "send" | "resend" | null>(null);
  const [preview, setPreview] = useState<ValidateResponse | null>(null);
  const [result, setResult] = useState<ExecuteResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Rows currently entered (paste OR csv-derived count for the CTA state).
  const pastedRows = useMemo(() => parsePasted(pasted), [pasted]);
  const hasInput = csvText !== null ? true : pastedRows.length > 0;

  const workspaceAssignments = useMemo(
    () => (workspaceId === NO_WORKSPACE ? [] : [{ teamId: workspaceId, role: workspaceRole }]),
    [workspaceId, workspaceRole],
  );

  const buildBody = useCallback(() => {
    if (csvText !== null) {
      return { mode: "csv" as const, csv: csvText, defaultRole };
    }
    return { mode: "rows" as const, rows: pastedRows, defaultRole };
  }, [csvText, pastedRows, defaultRole]);

  const runPreview = useCallback(async () => {
    setBusy("preview");
    setError(null);
    setResult(null);
    try {
      const body = buildBody();
      const data =
        body.mode === "csv"
          ? ((await apiFetch(`/v1/orgs/${orgId}/invites/csv?dryRun=1`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ csv: body.csv, defaultRole: body.defaultRole, workspaceAssignments }),
            })) as ValidateResponse)
          : ((await apiFetch(`/v1/orgs/${orgId}/invites/bulk/validate`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ rows: body.rows, defaultRole: body.defaultRole, workspaceAssignments }),
            })) as ValidateResponse);
      setPreview(data);
    } catch (err) {
      const safe = toSafeUserError(err, { message: "Failed to preview invites." });
      setError(safe.message);
      notifyApiError(addToast, err, { message: "Failed to preview invites." });
    } finally {
      setBusy(null);
    }
  }, [orgId, buildBody, workspaceAssignments, addToast]);

  // PRO-097 — a batch that invites anyone as ORG_OWNER asks the inviting owner
  // to prove it is them (STEP_UP_REQUIRED with this account's methods).
  const [sendStepUp, setSendStepUp] = useState<null | { methods: StepUpMethods; message: string }>(null);

  const runSend = useCallback(async (proof?: StepUpProof) => {
    setBusy("send");
    setError(null);
    try {
      const body = buildBody();
      const stepUp = proof ? { stepUp: proof } : {};
      const data =
        body.mode === "csv"
          ? ((await apiFetch(`/v1/orgs/${orgId}/invites/csv`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ csv: body.csv, defaultRole: body.defaultRole, workspaceAssignments, ...stepUp }),
            })) as ExecuteResponse)
          : ((await apiFetch(`/v1/orgs/${orgId}/invites/bulk`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ rows: body.rows, defaultRole: body.defaultRole, workspaceAssignments, ...stepUp }),
            })) as ExecuteResponse);
      setSendStepUp(null);
      setResult(data);
      setPreview(null);
      const invited = data.summary.INVITED ?? 0;
      addToast(
        `Sent ${invited} invite${invited === 1 ? "" : "s"}.`,
        "success",
      );
    } catch (err) {
      const su = extractStepUp(err);
      if (su) {
        setSendStepUp(su);
        return;
      }
      const safe = toSafeUserError(err, { message: "Failed to send invites." });
      setError(safe.message);
      notifyApiError(addToast, err, { message: "Failed to send invites." });
    } finally {
      setBusy(null);
    }
  }, [orgId, buildBody, workspaceAssignments, addToast]);

  const runResend = useCallback(async () => {
    if (!result?.batchId) return;
    setBusy("resend");
    setError(null);
    try {
      const data = (await apiFetch(`/v1/orgs/${orgId}/invites/bulk/resend`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ batchId: result.batchId }),
      })) as ResendResponse;
      const resent = data.summary.RESENT ?? 0;
      addToast(
        `Resent ${resent} pending invite${resent === 1 ? "" : "s"}.`,
        "success",
      );
    } catch (err) {
      const safe = toSafeUserError(err, { message: "Failed to resend invites." });
      setError(safe.message);
      notifyApiError(addToast, err, { message: "Failed to resend invites." });
    } finally {
      setBusy(null);
    }
  }, [orgId, result, addToast]);

  const downloadTemplate = useCallback(() => {
    // The backend also serves this at GET /v1/orgs/:id/invites/csv-template
    // (text/csv attachment); apiFetch only decodes JSON, so we emit the
    // identical template client-side to avoid a raw-fetch detour.
    triggerDownload(STATIC_TEMPLATE);
  }, []);

  const onFile = useCallback((file: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setCsvText(String(reader.result ?? ""));
      setCsvName(file.name);
      setPasted("");
      setPreview(null);
      setResult(null);
    };
    reader.readAsText(file);
  }, []);

  const clearCsv = useCallback(() => {
    setCsvText(null);
    setCsvName(null);
    if (fileRef.current) fileRef.current.value = "";
  }, []);

  const previewColumns: DataTableColumn<ValidateRow>[] = useMemo(
    () => (void collaborationDisplayLocale, [
      { key: "line", header: expansionCopy.text("Line"), render: (r) => r.line ?? "—" },
      { key: "email", header: expansionCopy.text("Email"), render: (r) => r.email || "(blank)" },
      { key: "role", header: expansionCopy.text("Role"), render: (r) => ORG_ROLE_LABEL[r.role] ?? r.role },
      {
        key: "outcome",
        header: expansionCopy.text("Outcome"),
        render: (r) => (
          <Badge tone={outcomeTone(r.outcome)} subtle>
            {expansionCopy.text(identifierLabel(r.outcome))}
          </Badge>
        ),
      },
      { key: "reason", header: expansionCopy.text("Detail"), render: (r) => r.reason ?? "" },
    ]),
    [expansionCopy, collaborationDisplayLocale],
  );

  const resultColumns: DataTableColumn<ExecuteRow>[] = useMemo(
    () => (void collaborationDisplayLocale, [
      { key: "line", header: expansionCopy.text("Line"), render: (r) => r.line ?? "—" },
      { key: "email", header: expansionCopy.text("Email"), render: (r) => r.email || "(blank)" },
      { key: "role", header: expansionCopy.text("Role"), render: (r) => ORG_ROLE_LABEL[r.role] ?? r.role },
      {
        key: "outcome",
        header: expansionCopy.text("Outcome"),
        render: (r) => (
          <Badge tone={outcomeTone(r.outcome)} subtle>
            {expansionCopy.text(identifierLabel(r.outcome))}
          </Badge>
        ),
      },
      { key: "reason", header: expansionCopy.text("Detail"), render: (r) => r.reason ?? "" },
    ]),
    [expansionCopy, collaborationDisplayLocale],
  );

  const active = preview ?? result;

  return (
    <section
      data-testid="org-admin-bulk-invite"
      data-org-id={orgId}
      style={{ display: "flex", flexDirection: "column", gap: 16 }}
    >
      {/* ------------------- INPUT ------------------- */}
      <Card
        variant="summary"
        title={expansionCopy.text("Bulk invite members")}
        subtitle={expansionCopy.text("Paste emails or upload a CSV, choose a default role and a workspace, preview the per-row outcome, then send. With no workspace, invitees join the organization and see no records until someone gives them access.")}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <label style={{ fontSize: 13, fontWeight: 600, color: "var(--ink-secondary, #475569)" }}>{expansionCopy.text("Paste emails (one per line; optional ")}<code>{expansionCopy.text(",ROLE")}</code>{expansionCopy.text(")")}<textarea
              value={pasted}
              onChange={(e) => {
                setPasted(e.target.value);
                if (csvText !== null) clearCsv();
                setPreview(null);
                setResult(null);
              }}
              disabled={busy !== null || csvText !== null}
              title={
                busy === null && csvText !== null
                  ? expansionCopy.text("A CSV file is loaded — clear it to paste addresses instead.")
                  : undefined
              }
              placeholder={expansionCopy.text("alice@example.com\nbob@example.com,ORG_AUDITOR")}
              data-testid="bulk-invite-paste"
              rows={6}
              style={{ ...inputStyle, minHeight: 120, padding: 12, fontFamily: "monospace" }}
            />
          </label>

          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => onFile(e.target.files?.[0] ?? null)}
              disabled={busy !== null}
              data-testid="bulk-invite-csv-file"
              style={{ fontSize: 13 }}
            />
            {csvName ? (
              <span style={subtleText} data-testid="bulk-invite-csv-name">
                {csvName}{" "}
                <button
                  type="button"
                  onClick={clearCsv}
                  style={{ border: "none", background: "none", color: "var(--accent, #2563eb)", cursor: "pointer", fontSize: 12 }}
                >{expansionCopy.text("clear")}</button>
              </span>
            ) : null}
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => downloadTemplate()}
              data-testid="bulk-invite-download-template"
            >{expansionCopy.text("Download CSV template")}</Button>
          </div>

          <div style={{ display: "flex", alignItems: "end", gap: 12, flexWrap: "wrap" }}>
            <label style={{ fontSize: 13, fontWeight: 600, color: "var(--ink-secondary, #475569)" }}>{expansionCopy.text("Default role")}<div style={{ width: 220, maxWidth: "100%", marginTop: 4 }}>
                <AppListbox<OrgRole>
                  ariaLabel={expansionCopy.text("Default role")}
                  value={defaultRole}
                  onChange={setDefaultRole}
                  disabled={busy !== null}
                  options={ALL_ORG_ROLES.map((r) => ({ value: r, label: ORG_ROLE_LABEL[r] }))}
                  triggerProps={{ "data-testid": "bulk-invite-default-role" }}
                />
              </div>
            </label>
            <label style={{ fontSize: 13, fontWeight: 600, color: "var(--ink-secondary, #475569)" }}>{expansionCopy.text("Workspace")}<div style={{ width: 240, maxWidth: "100%", marginTop: 4 }}>
                <AppListbox
                  ariaLabel={expansionCopy.text("Workspace")}
                  value={workspaceId}
                  onChange={setWorkspaceId}
                  disabled={busy !== null || workspaces === null}
                  disabledReason={workspaces === null ? expansionCopy.text("Loading the workspaces of this organization.") : undefined}
                  options={[
                    { value: NO_WORKSPACE, label: filterOptionLabel("No workspace", expansionCopy.locale) },
                    ...(workspaces ?? []).map((w) => ({ value: w.workspaceId, label: w.name })),
                  ]}
                  triggerProps={{ "data-testid": "bulk-invite-workspace" }}
                />
              </div>
            </label>
            {workspaceId !== NO_WORKSPACE ? (
              <label style={{ fontSize: 13, fontWeight: 600, color: "var(--ink-secondary, #475569)" }}>{expansionCopy.text("Workspace access")}<div style={{ width: 160, maxWidth: "100%", marginTop: 4 }}>
                  <AppListbox<WorkspaceRole>
                    ariaLabel={expansionCopy.text("Workspace access")}
                    value={workspaceRole}
                    onChange={setWorkspaceRole}
                    disabled={busy !== null}
                    options={WORKSPACE_ROLES.map(option => ({ ...option, label: controlText(option.label, expansionCopy.locale) }))}
                    triggerProps={{ "data-testid": "bulk-invite-workspace-role" }}
                  />
                </div>
              </label>
            ) : null}
            <Button
              type="button"
              variant="secondary"
              onClick={() => void runPreview()}
              disabled={busy !== null || !hasInput}
              disabledReason={!hasInput ? expansionCopy.text("Paste addresses or load a CSV file first.") : undefined}
              loading={busy === "preview"}
              data-testid="bulk-invite-preview"
            >{expansionCopy.text("Preview")}</Button>
            <Button
              type="button"
              variant="primary"
              onClick={() => void runSend()}
              disabled={busy !== null || !hasInput}
              disabledReason={!hasInput ? expansionCopy.text("Paste addresses or load a CSV file first.") : undefined}
              loading={busy === "send"}
              data-testid="bulk-invite-send"
            >{expansionCopy.text("Send invites")}</Button>
          </div>

          {sendStepUp ? (
            <StepUpVerify
              title={expansionCopy.text("Confirm inviting new organization owners.")}
              methods={sendStepUp.methods}
              initialError={sendStepUp.message}
              busy={busy === "send"}
              onSubmit={(proof) => void runSend(proof)}
              onCancel={() => setSendStepUp(null)}
            />
          ) : null}

          {error ? (
            <div
              role="alert"
              data-state="error"
              style={{
                padding: "8px 12px",
                border: "1px solid var(--status-risk-border, #fecaca)",
                background: "var(--status-risk-bg, #fef2f2)",
                color: "var(--status-risk-fg, #991b1b)",
                borderRadius: 8,
                fontSize: 13,
              }}
            >
              {expansionCopy.text(error)}
            </div>
          ) : null}
        </div>
      </Card>

      {/* ------------------- SEAT + SUMMARY ------------------- */}
      {active ? (
        <Card variant="admin" padding="compact" data-testid="bulk-invite-summary">
          <div style={{ display: "flex", gap: 20, flexWrap: "wrap", alignItems: "center" }}>
            {active.seatPreview.hasSeatCap ? (
              <div style={{ fontSize: 13, color: "var(--ink-secondary, #475569)" }} data-testid="bulk-invite-seat-preview">{expansionCopy.text("Seats: ")}<strong>{active.seatPreview.used}</strong>{expansionCopy.text(" used /")}{" "}
                <strong>{active.seatPreview.included}</strong>{expansionCopy.text(" included ·")}{" "}{expansionCopy.text("after invite ")}<strong>{active.seatPreview.afterInvite}</strong>
              </div>
            ) : (
              <div style={subtleText}>{expansionCopy.text("No seat cap configured for this org.")}</div>
            )}
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {Object.entries(active.summary).map(([outcome, count]) => (
                <Badge key={outcome} tone={outcomeTone(outcome)} subtle>
                  {outcome}{expansionCopy.text(": ")}{count}
                </Badge>
              ))}
            </div>
          </div>
          {active.truncated ? (
            <div
              role="alert"
              data-testid="bulk-invite-truncation"
              style={{ marginTop: 10, fontSize: 12.5, color: "var(--status-warn-fg, #92400e)" }}
            >
              {active.truncated.note}
            </div>
          ) : null}
          {result?.batchId ? (
            <div style={{ marginTop: 10, display: "flex", gap: 10, alignItems: "center" }}>
              <span style={subtleText}>{expansionCopy.text("Batch ")}{result.batchId}</span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void runResend()}
                loading={busy === "resend"}
                disabled={busy !== null}
                data-testid="bulk-invite-resend-failed"
              >{expansionCopy.text("Resend failed")}</Button>
            </div>
          ) : null}
        </Card>
      ) : null}

      {/* ------------------- PER-ROW OUTCOMES ------------------- */}
      {preview ? (
        <PageSection title={expansionCopy.text("Preview (dry run — nothing was created)")}>
          <div data-testid="bulk-invite-preview-table">
            <DataTable
              ariaLabel={expansionCopy.text("Bulk invite preview")}
              columns={expansionCopy.columns(previewColumns)}
              rows={preview.rows}
              getRowId={(r, i) => `${r.email}-${i}`}
              emptyState={<EmptyState title={expansionCopy.text("No rows to invite")} purpose="Add emails or upload a CSV." />}
            />
          </div>
        </PageSection>
      ) : null}

      {result ? (
        <PageSection title={expansionCopy.text("Results")}>
          <div data-testid="bulk-invite-result-table">
            <DataTable
              ariaLabel={expansionCopy.text("Bulk invite results")}
              columns={expansionCopy.columns(resultColumns)}
              rows={result.rows}
              getRowId={(r, i) => `${r.email}-${i}`}
              emptyState={<EmptyState title={expansionCopy.text("No rows processed")} purpose="Nothing to send." />}
            />
          </div>
        </PageSection>
      ) : null}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Client-side static CSV template fallback (kept in lock-step with the
// backend GET /v1/orgs/:id/invites/csv-template body).
// ---------------------------------------------------------------------------
const STATIC_TEMPLATE =
  "email,role\r\nalice@example.com,ORG_MEMBER\r\nbob@example.com,ORG_AUDITOR\r\n";

function triggerDownload(csv: string) {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "proovra-bulk-invite-template.csv";
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
