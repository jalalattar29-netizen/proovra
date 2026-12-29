"use client";
import { filterOptionLabel } from "../../../../lib/filter-option-copy";
import {useClosureCopy} from "../../../../lib/closure-copy/use-closure-copy";

/**
 * Phase M3 — SIU panel for the case workspace.
 *
 * Bounded UI that lets the operator:
 *   * view + upsert the SIU profile
 *   * see the bounded evidence checklist + status per item
 *   * view review indicators (NEVER labelled as fraud)
 *   * request a follow-up
 *   * (PRO-CENZ-01, EP-1082..EP-1086) set a checklist item's status, map a
 *     record of the case to it, mark an evidence gap, request a follow-up and
 *     move a follow-up on — offered only when the read says viewer.canWrite
 *     (SiuReviewActions.tsx)
 *   * run an export preflight
 *   * download an SIU bundle (when preflight clears; warnings require
 *     an explicit operator reason)
 *
 * Hard rules:
 *   * Bounded copy on every label. NEVER claims fraud / authenticity /
 *     admissibility.
 *   * No PII rendering when the API returns redacted placeholders.
 *   * Loading / error / empty / blocked states are explicit.
 */
import { identifierLabel, SIU_CLAIM_TYPES } from "@proovra/shared";
import { useCallback, useEffect, useMemo, useState } from "react";

import { AppListbox } from "../../../../components/app-primitives/AppListbox";
import { apiFetch } from "../../../../lib/api";
import { toSafeUserError } from "../../../../lib/feedback/toSafeUserError";
import {
  StepUpModal,
  isStepUpCancelled,
  useStepUpAction,
} from "../../../../components/identity-security/StepUpModal";
import {
  SiuChecklistItemEditor,
  SiuFollowUpsSection,
  type SiuEvidenceOption,
} from "./SiuReviewActions";

const SIU_STANDING_CAPTION =
  "SIU bundles are operational signals. They do not determine fraud, authorship, or legal admissibility.";

type ClaimType =
  | "auto"
  | "property"
  | "injury"
  | "liability"
  | "travel"
  | "cyber"
  | "other";

type InvestigationStatus =
  | "intake"
  | "collecting"
  | "review"
  | "follow_up"
  | "export_ready"
  | "exported"
  | "closed";

type ChecklistItemStatus =
  | "missing"
  | "submitted"
  | "mapped"
  | "satisfied"
  | "waived";

type ChecklistItem = {
  itemId: string;
  label: string;
  required: boolean;
  status: ChecklistItemStatus;
  mappedEvidenceIds: ReadonlyArray<string>;
  note: string | null;
};

type ReviewIndicator = {
  code: string;
  explanation: string;
  evidenceId: string | null;
  observedAtUtc: string;
  severity: "info" | "warning" | "block_export";
};

type FollowUpRequest = {
  id: string;
  checklistItemId: string;
  status:
    | "open"
    | "sent"
    | "received"
    | "satisfied"
    | "expired"
    | "cancelled";
  dueByUtc: string | null;
  requestedAtUtc: string;
  note: string | null;
  intakeLinkId: string | null;
  receivedAtUtc: string | null;
  returnedEvidenceIds: ReadonlyArray<string>;
};

type Profile = {
  schemaVersion: string;
  caseId: string;
  teamId: string;
  createdAtUtc: string;
  updatedAtUtc: string;
  claimType: ClaimType;
  investigationStatus: InvestigationStatus;
  claimNumber: string | null;
  policyReference: string | null;
  incidentDate: string | null;
  incidentLocation: string | null;
  lossDescription: string | null;
  assignedAdjusterUserId: string | null;
  assignedSIUReviewerUserId: string | null;
  claimantName: string | null;
  claimantContact: string | null;
  privacyGatedFieldsExposed: boolean;
  intakeTemplateId: string | null;
  checklist: ReadonlyArray<ChecklistItem>;
  reviewIndicators: ReadonlyArray<ReviewIndicator>;
  followUps: ReadonlyArray<FollowUpRequest>;
};

type ExportHistoryRow = {
  id: string;
  exportStatus: string;
  readinessState: string;
  warningCodes: ReadonlyArray<string>;
  blockerCodes: ReadonlyArray<string>;
  warningExportReason: string | null;
  artifactSha256: string | null;
  manifestSha256: string | null;
  artifactSizeBytes: string | null;
  artifactInclusion: {
    reportsIncluded: number;
    reportsMissing: number;
    verificationPackagesIncluded: number;
    verificationPackagesMissing: number;
  } | null;
  generatedByUserId: string | null;
  generatedAtUtc: string;
  downloadedAtUtc: string | null;
};

type PreflightFinding = {
  code: string;
  severity: "warning" | "blocker";
  detail: string;
  evidenceId: string | null;
};

type Preflight = {
  caseId: string;
  evaluatedAtUtc: string;
  readiness: "ready" | "ready_with_warnings" | "blocked" | "unavailable";
  findings: ReadonlyArray<PreflightFinding>;
  totals: {
    warnings: number;
    blockers: number;
    requiredChecklistItems: number;
    satisfiedChecklistItems: number;
    openFollowUps: number;
  };
  limitations: ReadonlyArray<string>;
};

/**
 * PRO-CENZ-01 — what the profile read projects about the SIU writes for this
 * reader (siu.routes.ts `projectSiuViewer`, the write routes' own gate).
 */
type SiuViewer = {
  canWrite: boolean;
  disabledCode: string | null;
  disabledReason: string | null;
};

export type SiuPanelProps = {
  caseId: string;
  /** The workspace of the case: a step-up is bound to it, not to the active one. */
  teamId: string | null;
  /**
   * The case's records this reader can open (the matter envelope's evidence
   * section), offered when mapping a record to a checklist item or recording
   * the record a follow-up returned. The server re-checks reach and the link.
   */
  evidenceOptions?: ReadonlyArray<SiuEvidenceOption>;
};

export function SiuPanel({ caseId, teamId, evidenceOptions = [] }: SiuPanelProps) {
  const closureCopy = useClosureCopy();
  const stepUp = useStepUpAction({ teamId });
  const [profile, setProfile] = useState<Profile | null>(null);
  // Absent (an older API, or no profile yet): no write control is offered.
  const [viewer, setViewer] = useState<SiuViewer | null>(null);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [preflight, setPreflight] = useState<Preflight | null>(null);
  const [history, setHistory] = useState<ReadonlyArray<ExportHistoryRow> | null>(null);
  const [piiRevealed, setPiiRevealed] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [exportReason, setExportReason] = useState("");
  const [newClaimType, setNewClaimType] = useState("auto");

  // PRO-K1-10 — create the profile from the tab; a refusal shows the server's sentence.
  const createProfile = async () => {
    setBusy(true);
    setErr(null);
    try {
      await apiFetch(`/v1/cases/${caseId}/siu-profile`, {
        method: "PUT",
        body: JSON.stringify({ claimType: newClaimType }),
      });
      await loadProfile();
    } catch (e) {
      setErr(toSafeUserError(e, { message: "Couldn't create the investigation profile." }).message);
    } finally {
      setBusy(false);
    }
  };

  const loadProfile = useCallback(async () => {
    try {
      const res = (await apiFetch(`/v1/cases/${caseId}/siu-profile`)) as
        | {
            profile: Profile;
            durable?: boolean;
            storage?: string;
            piiRedacted?: boolean;
            viewer?: SiuViewer;
          }
        | { error: { code: string } };
      if ("profile" in res) {
        setProfile(res.profile);
        setPiiRevealed(res.profile.privacyGatedFieldsExposed);
        setViewer(res.viewer ?? null);
      } else {
        // Phase CASE-DETAIL-PERSONAL-UX — backend returned the
        // `{error:{code:...}}` envelope (e.g. `siu_profile_not_found`).
        // Treat it as the empty-state, NEVER render the raw JSON.
        setProfile(null);
      }
    } catch (e) {
      // Phase CASE-DETAIL-PERSONAL-UX — `apiFetch` rejects with a
      // message whose body is sometimes the raw JSON error payload
      // (`{"error":{"code":"siu_profile_not_found",...}}`). The
      // previous handler dropped `e.message` straight into the UI,
      // exposing that JSON. We now treat any 404 + the canonical
      // `siu_profile_not_found` code as the empty-state, and use a
      // bounded "couldn't load" sentence for every other error
      // shape. Raw payloads never reach the DOM.
      if (e instanceof Error) {
        // Internal error-kind detection only — raw message is regex-tested
        // to spot the empty-state code, never rendered.
        const msg = e.message;
        if (/404/.test(msg) || /siu_profile_not_found/.test(msg)) {
          setProfile(null);
          return;
        }
      }
      setErr("Couldn't load the investigation profile right now.");
    }
  }, [caseId]);

  const loadHistory = useCallback(async () => {
    try {
      const res = (await apiFetch(`/v1/cases/${caseId}/siu-exports`)) as {
        exports: ReadonlyArray<ExportHistoryRow>;
      };
      setHistory(res.exports);
    } catch {
      setHistory([]);
    }
  }, [caseId]);

  const revealPii = useCallback(async () => {
    try {
      const res = (await stepUp.runStepUpAction((stepUpHeaders) =>
        apiFetch(`/v1/cases/${caseId}/siu-profile/reveal-pii`, {
          method: "POST",
          headers: { ...(stepUpHeaders ?? {}) },
        }),
      )) as { profile: Profile; piiRedacted: false };
      setProfile(res.profile);
      setPiiRevealed(true);
    } catch (e) {
      if (isStepUpCancelled(e)) return;
      // Phase CASE-DETAIL-PERSONAL-UX — bounded user-safe error copy
      // regardless of backend response shape. Raw JSON payloads
      // never reach the DOM.
      setErr("PII reveal failed. This action needs an additional security step.");
    }
  }, [caseId, stepUp]);

  useEffect(() => {
    void loadProfile();
    void loadHistory();
  }, [loadProfile, loadHistory]);

  const runPreflight = useCallback(async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = (await apiFetch(
        `/v1/cases/${caseId}/siu-export/preflight`,
      )) as { preflight: Preflight };
      setPreflight(res.preflight);
    } catch {
      // Phase CASE-DETAIL-PERSONAL-UX — bounded user-safe error copy.
      setErr("Couldn't run the export preflight check right now.");
    } finally {
      setBusy(false);
    }
  }, [caseId]);

  const generateExport = useCallback(async () => {
    if (!preflight) return;
    if (preflight.readiness === "blocked") return;
    if (
      preflight.readiness === "ready_with_warnings" &&
      exportReason.trim().length < 8
    ) {
      setErr(
        "Export with warnings requires a bounded reason (at least 8 chars).",
      );
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      // POST returns binary ZIP; we trigger a browser download, so this cannot
      // go through `apiFetch` (which is shaped for JSON).
      //
      // AUDIT-002 (2026-08-15): this called a RELATIVE `/v1/...`, which the
      // browser resolved against the WEB origin. There is no `/v1` rewrite in
      // next.config, so every SIU export 404'd against Next and never reached
      // the API — and it carried no Authorization header either. It now uses
      // the ONE API origin and attaches the same bearer fallback the other
      // binary-download call sites use.
      const { apiBaseUrl, readApiToken } = await import("../../../../lib/api");
      const memToken = readApiToken();
      const headers: Record<string, string> = {
        "content-type": "application/json",
      };
      if (memToken) headers["Authorization"] = `Bearer ${memToken}`;

      // Every export takes a fresh step-up. The body is binary on success, so a
      // refusal is read here and raised in the shape the step-up hook acts on.
      const res = await stepUp.runStepUpAction(async (stepUpHeaders) => {
        const answer = await fetch(`${apiBaseUrl()}/v1/cases/${caseId}/siu-export`, {
          method: "POST",
          credentials: "include",
          headers: { ...headers, ...(stepUpHeaders ?? {}) },
          body: JSON.stringify({
            warningExportReason:
              preflight.readiness === "ready_with_warnings"
                ? exportReason.trim()
                : null,
          }),
        });
        if (answer.status === 401) {
          const refusal = (await answer
            .clone()
            .json()
            .catch(() => null)) as { error?: { code?: string; details?: unknown } } | null;
          if (refusal?.error?.code === "STEP_UP_REQUIRED") {
            throw Object.assign(new Error("Step-up required"), {
              code: "STEP_UP_REQUIRED",
              statusCode: 401,
              details: refusal.error.details,
            });
          }
        }
        return answer;
      });
      if (!res.ok) {
        // Phase CASE-DETAIL-PERSONAL-UX — never render the raw body
        // (it may be a JSON error payload, an HTML 500 page, etc.).
        // Surface only the bounded HTTP status + a human sentence.
        await res.text().catch(() => "");
        setErr(
          res.status === 403
            ? "Export refused — you don't have permission to export this case."
            : res.status === 409
              ? "Export refused — the case isn't ready to export yet. Run preflight and resolve any blockers."
              : "The export was refused. Try again.",
        );
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `siu-export-${caseId}.zip`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      if (isStepUpCancelled(e)) return;
      // Phase CASE-DETAIL-PERSONAL-UX — bounded user-safe error copy.
      setErr("Couldn't export the case right now. Try again or contact support.");
    } finally {
      setBusy(false);
    }
  }, [caseId, exportReason, preflight, stepUp]);

  /**
   * PHASE 13 §C — NEW-027. The history row's Download control was an
   * `<a href="/v1/cases/…/download">`, a RELATIVE path that resolves against
   * the Next origin, not the API's. The API is a different origin
   * (`apiBaseUrl()`), so the link 404'd every time it was clicked — and it also
   * carried no bearer token, which the sibling export call two hundred lines
   * above already knew to attach.
   *
   * It now uses the same binary-download idiom as that sibling: absolute API
   * origin, credentials, bearer header, blob, revoke. The failure states are
   * the ones the caller can act on rather than a raw status code.
   */
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const downloadExport = useCallback(
    async (exportId: string) => {
      setErr(null);
      setDownloadingId(exportId);
      try {
        const { apiBaseUrl, readApiToken } = await import("../../../../lib/api");
        const memToken = readApiToken();
        const headers: Record<string, string> = {};
        if (memToken) headers["Authorization"] = `Bearer ${memToken}`;
        const res = await fetch(
          `${apiBaseUrl()}/v1/cases/${caseId}/siu-exports/${exportId}/download`,
          { method: "GET", credentials: "include", headers },
        );
        if (!res.ok) {
          await res.text().catch(() => "");
          setErr(
            res.status === 403
              ? "Download refused — you don't have permission to download this export."
              : res.status === 404
                ? "That export is no longer available."
                : "The download was refused. Try again.",
          );
          return;
        }
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `siu-export-${caseId}-${exportId}.zip`;
        link.click();
        URL.revokeObjectURL(url);
      } catch {
        setErr("Couldn't download that export right now. Try again or contact support.");
      } finally {
        setDownloadingId(null);
      }
    },
    [caseId],
  );

  const summary = useMemo(() => {
    if (!profile) return null;
    const required = profile.checklist.filter((c) => c.required);
    const satisfied = required.filter(
      (c) => c.status === "satisfied" || c.status === "mapped",
    );
    return {
      requiredCount: required.length,
      satisfiedCount: satisfied.length,
      indicatorCount: profile.reviewIndicators.length,
      openFollowUps: profile.followUps.filter(
        (f) =>
          f.status === "open" ||
          f.status === "sent" ||
          f.status === "received",
      ).length,
    };
  }, [profile]);

  return (
    <section data-closure-ui={closureCopy.locale} data-testid="siu-panel" style={panelStyle}>
      <StepUpModal control={stepUp} />
      <header style={{ marginBottom: 12 }}>
        <h2 style={{ margin: 0, fontSize: 18 }}>{closureCopy.text("Insurance / SIU")}</h2>
        <p style={{ margin: "4px 0 0", color: "#475569", fontSize: 13 }}>
          {SIU_STANDING_CAPTION}
        </p>
      </header>

      {err ? (
        <div style={errBox} data-testid="siu-error">
          {err}
        </div>
      ) : null}

      {!profile ? (
        <>
          <p style={mutedText} data-testid="siu-empty">
            {/* Phase CASE-DETAIL-PERSONAL-UX — spec-locked empty-state
                copy. The prior text leaked the literal backend route
                path (`PUT /v1/cases/.../siu-profile`) into user copy. */}{closureCopy.text("No investigation profile has been created for this case.")}</p>
          {/* PRO-K1-10 — the entry point the tab lacked: create the profile
              through the existing route (the server decides who may: case
              mutation matrix, plan gate; claimant PII is edited separately). */}
          <div data-testid="siu-create">
            <span style={mutedText}>{closureCopy.text("Claim type")}</span>{" "}
            <AppListbox
              value={newClaimType}
              options={SIU_CLAIM_TYPES.map((t) => ({ value: t, label: filterOptionLabel(t.replace(/_/g, " "), closureCopy.locale) }))}
              onChange={(v) => setNewClaimType(v)}
              disabled={busy}
              ariaLabel={closureCopy.text("Claim type")}
              triggerProps={{ "data-testid": "siu-create-claim-type" }}
            />{" "}
            <button
              type="button"
              className="app-secondary-action"
              disabled={busy}
              onClick={() => void createProfile()}
              data-testid="siu-create-submit"
            >{closureCopy.text("Create investigation profile")}</button>
          </div>
        </>
      ) : (
        <>
          <table style={tableStyle} data-testid="siu-profile-summary">
            <tbody>
              <tr>
                <td style={th}>{closureCopy.text("Claim type")}</td>
                <td style={td}>
                  <code>{profile.claimType}</code>
                </td>
              </tr>
              <tr>
                <td style={th}>{closureCopy.text("Investigation status")}</td>
                <td style={td}>
                  <code>{profile.investigationStatus}</code>
                </td>
              </tr>
              <tr>
                <td style={th}>{closureCopy.text("Claim number")}</td>
                <td style={td}>{profile.claimNumber ?? "—"}</td>
              </tr>
              <tr>
                <td style={th}>{closureCopy.text("Incident date")}</td>
                <td style={td}>{profile.incidentDate ?? "—"}</td>
              </tr>
              <tr>
                <td style={th}>{closureCopy.text("Incident location")}</td>
                <td style={td}>{profile.incidentLocation ?? "—"}</td>
              </tr>
              <tr>
                <td style={th}>{closureCopy.text("Claimant name")}</td>
                <td style={td} data-testid="siu-claimant-name">
                  {profile.claimantName ?? "—"}
                  {!piiRevealed && profile.claimantName ? (
                    <button
                      type="button"
                      onClick={() => void revealPii()}
                      style={{ marginLeft: 8, ...ghostBtn }}
                      data-testid="siu-reveal-pii-button"
                    >{closureCopy.text("Reveal PII")}</button>
                  ) : null}
                </td>
              </tr>
            </tbody>
          </table>
          <p style={mutedText} data-testid="siu-durability-note">{closureCopy.text("Stored durably. Personal data is redacted by default; revealing it requires permission and a fresh sign-in check.")}</p>

          {summary ? (
            <div style={{ marginTop: 12, display: "flex", gap: 16 }}>
              <Stat label={closureCopy.text("Required")} value={`${summary.satisfiedCount}/${summary.requiredCount}`} />
              <Stat label={closureCopy.text("Indicators")} value={String(summary.indicatorCount)} />
              <Stat label={closureCopy.text("Open follow-ups")} value={String(summary.openFollowUps)} />
            </div>
          ) : null}

          {/* PRO-CENZ-01 — why the reviewer actions are not offered. */}
          {viewer && !viewer.canWrite && viewer.disabledReason ? (
            <p style={mutedText} data-testid="siu-read-only" data-disabled-code={viewer.disabledCode ?? ""}>
              {viewer.disabledReason}
            </p>
          ) : null}

          {/* Checklist */}
          <h3 style={h3}>{closureCopy.text("Evidence checklist")}</h3>
          <table style={tableStyle} data-testid="siu-checklist">
            <thead>
              <tr>
                <th style={th}>{closureCopy.text("Item")}</th>
                <th style={th}>{closureCopy.text("Required")}</th>
                <th style={th}>{closureCopy.text("Status")}</th>
                <th style={th}>{closureCopy.text("Mapped evidence")}</th>
                {viewer?.canWrite ? <th style={th}>{closureCopy.text("Action")}</th> : null}
              </tr>
            </thead>
            <tbody>
              {profile.checklist.map((item) => (
                <tr key={item.itemId}>
                  <td style={td}>{item.label}</td>
                  <td style={td}>{item.required ? closureCopy.text("yes") : closureCopy.text("no")}</td>
                  <td style={td}>
                    <span>{closureCopy.text(identifierLabel(item.status))}</span>
                  </td>
                  <td style={td}>{item.mappedEvidenceIds.length}</td>
                  {viewer?.canWrite ? (
                    <td style={td}>
                      <button
                        type="button"
                        style={ghostBtn}
                        onClick={() => setEditingItemId(item.itemId)}
                        data-testid={`siu-item-act-${item.itemId}`}
                        aria-expanded={editingItemId === item.itemId}
                      >{closureCopy.text("Review item")}</button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
          {viewer?.canWrite && editingItemId
            ? (() => {
                const item = profile.checklist.find((c) => c.itemId === editingItemId);
                return item ? (
                  <SiuChecklistItemEditor
                    key={item.itemId}
                    caseId={caseId}
                    item={item}
                    evidenceOptions={evidenceOptions}
                    onProfile={(next) => setProfile(next as Profile)}
                    onRefusal={() => void loadProfile()}
                    onFollowUpCreated={() => void loadProfile()}
                    onClose={() => setEditingItemId(null)}
                  />
                ) : null;
              })()
            : null}

          {/* Indicators */}
          <h3 style={h3}>{closureCopy.text("Review indicators")}</h3>
          <p style={mutedText}>{closureCopy.text("Operational signals that an SIU reviewer can act on. These are ")}<strong>{closureCopy.text("not")}</strong>{closureCopy.text(" fraud findings.")}</p>
          {profile.reviewIndicators.length > 0 ? (
            <ul data-testid="siu-indicators">
              {profile.reviewIndicators.map((ind, i) => (
                <li key={`${ind.code}-${i}`}>
                  <span>{closureCopy.text(identifierLabel(ind.code))}</span>{closureCopy.text(" — ")}{ind.explanation}{" "}
                  <span style={{ color: "#64748b" }}>{closureCopy.text("(")}{closureCopy.text(identifierLabel(ind.severity))}{closureCopy.text(")")}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p style={mutedText} data-testid="siu-indicators-empty">{closureCopy.text("No review indicator is recorded.")}{viewer?.canWrite ? closureCopy.text(" Open an item above to mark an evidence gap.") : ""}
            </p>
          )}

          {/* Follow-ups (EP-1085 / EP-1086) */}
          <h3 style={h3}>{closureCopy.text("Follow-up requests")}</h3>
          <SiuFollowUpsSection
            caseId={caseId}
            followUps={profile.followUps}
            checklist={profile.checklist}
            evidenceOptions={evidenceOptions}
            canWrite={viewer?.canWrite === true}
            onChanged={() => void loadProfile()}
          />

          {/* Export */}
          <h3 style={h3}>{closureCopy.text("SIU export")}</h3>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              onClick={() => void runPreflight()}
              disabled={busy}
              style={ghostBtn}
              data-testid="siu-preflight-button"
            >{closureCopy.text("Run preflight")}</button>
            <button
              type="button"
              onClick={() => void generateExport()}
              disabled={
                busy ||
                !preflight ||
                preflight.readiness === "blocked" ||
                preflight.readiness === "unavailable"
              }
              style={primaryBtn}
              data-testid="siu-export-button"
            >{closureCopy.text("Generate SIU bundle")}</button>
          </div>
          {preflight ? (
            <div style={{ marginTop: 8 }} data-testid="siu-preflight-result">
              <p>{closureCopy.text("Readiness: ")}<code>{preflight.readiness}</code>{closureCopy.text(" · warnings:")}{" "}
                <strong>{preflight.totals.warnings}</strong>{closureCopy.text(" · blockers:")}{" "}
                <strong>{preflight.totals.blockers}</strong>
              </p>
              {preflight.readiness === "ready_with_warnings" ? (
                <input
                  type="text"
                  placeholder={closureCopy.text("Bounded reason for exporting with warnings (≥8 chars)")}
                  value={exportReason}
                  onChange={(e) => setExportReason(e.target.value)}
                  data-testid="siu-export-reason"
                  style={{ width: "100%", padding: 6, marginTop: 4 }}
                />
              ) : null}
              {preflight.findings.length > 0 ? (
                <ul style={{ marginTop: 6 }}>
                  {preflight.findings.map((f, i) => (
                    <li key={`${f.code}-${i}`}>
                      <span>{closureCopy.text(identifierLabel(f.code))}</span>{closureCopy.text(" — ")}{f.detail}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}

          {/* Export history (Phase M3.1 + M3.2 download) */}
          {history && history.length > 0 ? (
            <>
              <h3 style={h3}>{closureCopy.text("Export history")}</h3>
              <table style={tableStyle} data-testid="siu-export-history">
                <thead>
                  <tr>
                    <th style={th}>{closureCopy.text("Generated (UTC)")}</th>
                    <th style={th}>{closureCopy.text("Status")}</th>
                    <th style={th}>{closureCopy.text("Readiness")}</th>
                    <th style={th}>{closureCopy.text("Reports")}</th>
                    <th style={th}>{closureCopy.text("Verification Packages")}</th>
                    <th style={th}>{closureCopy.text("Artifact SHA-256")}</th>
                    <th style={th}>{closureCopy.text("Action")}</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((h) => {
                    const downloadable =
                      h.exportStatus === "generated" ||
                      h.exportStatus === "downloaded";
                    return (
                      <tr data-closure-ui={closureCopy.locale} key={h.id}>
                        <td style={td}>
                          <code>{h.generatedAtUtc}</code>
                        </td>
                        <td style={td}>
                          <code>{h.exportStatus}</code>
                        </td>
                        <td style={td}>
                          <code>{h.readinessState}</code>
                        </td>
                        <td style={td}>
                          {h.artifactInclusion
                            ? closureCopy.text(`${h.artifactInclusion.reportsIncluded} included / ${h.artifactInclusion.reportsMissing} missing`)
                            : "—"}
                        </td>
                        <td style={td}>
                          {h.artifactInclusion
                            ? closureCopy.text(`${h.artifactInclusion.verificationPackagesIncluded} included / ${h.artifactInclusion.verificationPackagesMissing} missing`)
                            : "—"}
                        </td>
                        <td style={td}>
                          <code>
                            {h.artifactSha256
                              ? `${h.artifactSha256.slice(0, 16)}…`
                              : "—"}
                          </code>
                        </td>
                        <td style={td}>
                          {downloadable ? (
                            <button
                              type="button"
                              onClick={() => void downloadExport(h.id)}
                              disabled={downloadingId === h.id}
                              aria-busy={downloadingId === h.id}
                              data-testid="siu-export-download-link"
                              style={{
                                background: "none",
                                border: "none",
                                padding: 0,
                                font: "inherit",
                                color: "#0f172a",
                                textDecoration: "underline",
                                cursor: downloadingId === h.id ? "wait" : "pointer",
                              }}
                            >
                              {downloadingId === h.id ? closureCopy.text("Downloading…") : closureCopy.text("Download")}
                            </button>
                          ) : (
                            <span style={{ color: "#94a3b8" }}>{closureCopy.text("—")}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <p style={mutedText} data-testid="siu-history-storage-note">{closureCopy.text("Each export is listed with its SHA-256 hashes so its integrity can be checked.")}</p>
            </>
          ) : null}

          {/* Standing limitations */}
          <h3 style={h3}>{closureCopy.text("Standing limitations")}</h3>
          <ul style={{ fontSize: 12 }}>
            <li>{closureCopy.text("This bundle is not a fraud determination.")}</li>
            <li>{closureCopy.text("This bundle does not prove that the content is true.")}</li>
            <li>{closureCopy.text("This bundle does not prove legal admissibility.")}</li>
            <li>{closureCopy.text("Review indicators are operational signals, not findings.")}</li>
            <li>{closureCopy.text("PROOVRA does not replace insurer core systems.")}</li>
          </ul>
        </>
      )}
    </section>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ minWidth: 120 }}>
      <div style={mutedText}>{label}</div>
      <div style={{ fontSize: 18, fontWeight: 700 }}>{value}</div>
    </div>
  );
}

const panelStyle: React.CSSProperties = {
  padding: 16,
  border: "1px solid #e2e8f0",
  background: "#ffffff",
  borderRadius: 8,
  fontSize: 13,
};
const tableStyle: React.CSSProperties = {
  width: "100%",
  borderCollapse: "collapse",
  fontSize: 12,
  marginTop: 4,
};
const th: React.CSSProperties = {
  padding: "4px 8px",
  borderBottom: "1px solid #f1f5f9",
  textAlign: "left",
  color: "#475569",
  fontWeight: 600,
  verticalAlign: "top",
};
const td: React.CSSProperties = {
  padding: "4px 8px",
  borderBottom: "1px solid #f1f5f9",
  verticalAlign: "top",
};
const h3: React.CSSProperties = {
  fontSize: 14,
  fontWeight: 600,
  marginTop: 16,
  marginBottom: 6,
};
const mutedText: React.CSSProperties = { color: "#475569", fontSize: 12 };
const errBox: React.CSSProperties = {
  padding: 10,
  background: "#fef2f2",
  border: "1px solid #fecaca",
  color: "#991b1b",
  borderRadius: 6,
  fontSize: 13,
  marginBottom: 8,
};
const primaryBtn: React.CSSProperties = {
  padding: "6px 12px",
  fontSize: 12,
  background: "var(--btn-primary-bg)",
  color: "var(--btn-primary-color)",
  border: "1px solid var(--btn-primary-border)",
  borderRadius: 6,
  cursor: "pointer",
};
const ghostBtn: React.CSSProperties = {
  ...primaryBtn,
  background: "#fff",
  color: "#0f172a",
  borderColor: "#cbd5e1",
};
