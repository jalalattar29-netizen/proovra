"use client"; import { ownedPresentationText } from "../../../../../lib/owned-presentation-copy";
import { useAssuranceCopy as useExpansionCopy } from "../../../../../lib/assurance-copy/use-assurance-copy";

/**
 * PHASE 12B — Session governance: contributor revocation + operator-triggered
 * reconciliation.
 *
 *   POST /v1/identity/contributor-sessions/:id/revoke
 *   POST /v1/admin/identity/sessions/reconcile-stale
 *   POST /v1/admin/identity/runtime/reconcile
 *
 * The two reconciles are the SAME sweeps the scheduler runs; triggering one by
 * hand is a mutation (it revokes stale sessions, releases quarantines, decays
 * trusted devices), so each one confirms, runs through step-up, and reports the
 * SERVER's outcome counts. Nothing here is fire-and-forget: if the sweep
 * changed nothing, the surface says it changed nothing.
 *
 * Contributor sessions have no list endpoint in the platform, so revocation is
 * targeted by the session id shown on the intake surface. A session id from
 * another organization is indistinguishable from one that does not exist, and
 * an already-revoked session is reported as such rather than as a success.
 */

import { useCallback, useState } from "react";

import { apiFetch } from "../../../../../lib/api";
import { formatUserDateTime } from "../../../../../lib/date";
import { useTenantGuard } from "../../../../../lib/platform-context";
import { Button } from "../../../../../components/ui/Button";
import { Card } from "../../../../../components/ui/Card";
import { PageSection } from "../../../../../components/ui/PageShell";
import { StatusBadge } from "../../../../../components/ui/StatusBadge";
import { useConfirmAction } from "../../../../../components/ui/ConfirmActionModal";
import {
  classifyFailure,
  isStepUpCancel,
  type SurfaceFailure,
} from "./identity-admin-shared";

type StepUpControl = {
  runStepUpAction: <T>(action: (headers?: Record<string, string>) => Promise<T>) => Promise<T>;
};

type RevokedSession = {
  id: string;
  status: string;
  revokedAtUtc: string | null;
  revokedReason: string | null;
  lastSeenAtUtc: string | null;
};

type StaleReconcileResult = {
  sessions: { scanned: number; staleDetected: number; swept: number };
  // B7A-F-003 — the platform-wide legs now run on the scheduler only; an
  // operator-triggered run answers `skipped: "scheduler_only"`.
  callbackAttempts: { swept: number; skipped?: string };
};

const SCHEDULER_ONLY_COPY = "Platform clean-up runs on the scheduler.";

type RuntimeReconcileResult = {
  risk: {
    scanned: number;
    recomputed: number;
    skippedCooldown: number;
    escalatedToQuarantine: number;
    highRiskCount: number;
  };
  decay: {
    scanned: number;
    decayed: number;
    autoInvalidated: number;
    quarantined: number;
  };
  releases: { released: number };
  geo: { swept: number; remaining: number | null; skipped?: string };
};

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fmt(iso: string | null): string {
  if (!iso) return "—";
  try {
    return formatUserDateTime(iso);
  } catch {
    return iso;
  }
}

export function SessionGovernanceSection({ stepUp }: { stepUp: StepUpControl }) {
  const expansionCopy = useExpansionCopy();
  const { stamp, isStale } = useTenantGuard();
  const { confirm } = useConfirmAction();

  const [sessionId, setSessionId] = useState("");
  const [reason, setReason] = useState("");
  const [revokeBusy, setRevokeBusy] = useState(false);
  const [revoked, setRevoked] = useState<RevokedSession | null>(null);
  const [revokeFailure, setRevokeFailure] = useState<SurfaceFailure | null>(null);

  const [staleBusy, setStaleBusy] = useState(false);
  const [staleResult, setStaleResult] = useState<StaleReconcileResult | null>(
    null,
  );
  const [staleFailure, setStaleFailure] = useState<SurfaceFailure | null>(null);

  const [runtimeBusy, setRuntimeBusy] = useState(false);
  const [runtimeResult, setRuntimeResult] =
    useState<RuntimeReconcileResult | null>(null);
  const [runtimeFailure, setRuntimeFailure] = useState<SurfaceFailure | null>(
    null,
  );

  // ---------------------------------------------------------------------------
  // Contributor session revocation
  // ---------------------------------------------------------------------------

  const revokeContributor = useCallback(async () => {
    const id = sessionId.trim();
    if (!UUID_RE.test(id)) {
      setRevokeFailure({
        kind: "error",
        message: "Enter the contributor session id shown on the intake surface.",
      });
      return;
    }
    const ok = await confirm({
      title: expansionCopy.text("Revoke this contributor session?"),
      description:
        expansionCopy.text("The external contributor loses access to the intake link immediately and cannot resume. Anything they already submitted is retained."),
      confirmLabel: expansionCopy.text("Revoke session"),
      tone: "danger",
      testId: "identity-contributor-session-revoke",
    });
    if (!ok) return;
    const captured = stamp();
    setRevokeBusy(true);
    setRevokeFailure(null);
    setRevoked(null);
    try {
      const res = await stepUp.runStepUpAction((headers) =>
        apiFetch(`/v1/identity/contributor-sessions/${id}/revoke`, {
          method: "POST",
          headers: { "content-type": "application/json", ...(headers ?? {}) },
          body: JSON.stringify(reason.trim() ? { reason: reason.trim() } : {}),
        }),
      );
      if (isStale(captured)) return;
      setRevoked(((res as { session?: RevokedSession })?.session ?? null));
    } catch (err) {
      if (isStale(captured)) return;
      if (isStepUpCancel(err)) return;
      setRevokeFailure(
        classifyFailure(err, "Could not revoke the contributor session."),
      );
    } finally {
      if (!isStale(captured)) setRevokeBusy(false);
    }
  }, [sessionId, reason, confirm, stepUp, stamp, isStale, expansionCopy]);

  // ---------------------------------------------------------------------------
  // Reconciles
  // ---------------------------------------------------------------------------

  const reconcileStale = useCallback(async () => {
    const ok = await confirm({
      title: expansionCopy.text("Reconcile stale sessions now?"),
      description:
        expansionCopy.text("Sessions idle past the workspace threshold are revoked, abandoned sign-in attempts are cleared, and the high-risk gauge is refreshed. People with revoked sessions must sign in again."),
      confirmLabel: expansionCopy.text("Run reconcile"),
      tone: "danger",
      testId: "identity-reconcile-stale",
    });
    if (!ok) return;
    const captured = stamp();
    setStaleBusy(true);
    setStaleFailure(null);
    setStaleResult(null);
    try {
      const res = await stepUp.runStepUpAction((headers) =>
        apiFetch("/v1/admin/identity/sessions/reconcile-stale", {
          method: "POST",
          headers: { "content-type": "application/json", ...(headers ?? {}) },
          body: JSON.stringify({}),
        }),
      );
      if (isStale(captured)) return;
      setStaleResult(res as StaleReconcileResult);
    } catch (err) {
      if (isStale(captured)) return;
      if (isStepUpCancel(err)) return;
      setStaleFailure(
        classifyFailure(err, "Could not run the stale-session reconcile."),
      );
    } finally {
      if (!isStale(captured)) setStaleBusy(false);
    }
  }, [confirm, stepUp, stamp, isStale, expansionCopy]);

  const reconcileRuntime = useCallback(async () => {
    const ok = await confirm({
      title: expansionCopy.text("Run the runtime reconcile now?"),
      description:
        expansionCopy.text("Session risk is recomputed, stale trusted devices decay, and quarantines whose hold has elapsed are released."),
      confirmLabel: expansionCopy.text("Run reconcile"),
      tone: "danger",
      testId: "identity-reconcile-runtime",
    });
    if (!ok) return;
    const captured = stamp();
    setRuntimeBusy(true);
    setRuntimeFailure(null);
    setRuntimeResult(null);
    try {
      const res = await stepUp.runStepUpAction((headers) =>
        apiFetch("/v1/admin/identity/runtime/reconcile", {
          method: "POST",
          headers: { "content-type": "application/json", ...(headers ?? {}) },
          body: JSON.stringify({}),
        }),
      );
      if (isStale(captured)) return;
      setRuntimeResult(res as RuntimeReconcileResult);
    } catch (err) {
      if (isStale(captured)) return;
      if (isStepUpCancel(err)) return;
      setRuntimeFailure(
        classifyFailure(err, "Could not run the runtime reconcile."),
      );
    } finally {
      if (!isStale(captured)) setRuntimeBusy(false);
    }
  }, [confirm, stepUp, stamp, isStale, expansionCopy]);

  return (
    <PageSection
      title={expansionCopy.text("Session governance")}
      description={expansionCopy.text("Revoke a single external contributor session, or run the same reconciliation sweeps the scheduler runs and see exactly what changed.")}
    >
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
          gap: 12,
        }}
      >
        <Card
          variant="admin"
          padding="comfortable"
          title={expansionCopy.text("Contributor session")}
          data-identity-contributor-session-panel
        >
          <p className="adm-help" style={{ marginTop: 0 }}>{expansionCopy.text("Contributor sessions belong to intake links, not to members. Copy the session id from the intake surface; a session from another organization will report as not found.")}</p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input
              data-identity-contributor-session-id
              aria-label={expansionCopy.text("Contributor session ID to revoke")}
              className="adm-input" style={{ maxWidth: 320 }}
              value={sessionId}
              placeholder={expansionCopy.text("Contributor session ID")}
              onChange={(e) => setSessionId(e.target.value.trim())}
            />
            <input
              data-identity-contributor-session-reason
              aria-label={expansionCopy.text("Optional reason for revoking the contributor session")}
              className="adm-input" style={{ maxWidth: 240 }}
              value={reason}
              maxLength={400}
              placeholder={expansionCopy.text("Reason (optional)")}
              onChange={(e) => setReason(e.target.value)}
            />
            <Button
              variant="destructive"
              size="sm"
              data-identity-contributor-session-revoke
              disabled={revokeBusy || sessionId.trim().length === 0}
              loading={revokeBusy}
              /* DISABLED WITH THE REASON. A destructive control that refuses
                 silently is the worst case of it: the operator cannot tell
                 whether they lack the authority or simply have not filled the
                 field. */
              title={
                revokeBusy
                  ? ownedPresentationText("A revoke request is in flight.", expansionCopy.locale)
                  : sessionId.trim().length === 0
                    ? ownedPresentationText("Enter the session id to revoke.", expansionCopy.locale)
                    : undefined
              }
              onClick={() => void revokeContributor()}
            >{expansionCopy.text("Revoke session")}</Button>
          </div>
          {expansionCopy.text(revokeFailure ? (
            <div
              data-identity-contributor-session-failure={revokeFailure.kind}
              className="adm-help" style={{ marginTop: 8, color: "var(--danger-strong)" }}
            >
              {revokeFailure.message}
            </div>
          ) : null)}
          {expansionCopy.text(revoked ? (
            <div
              data-identity-contributor-session-result
              style={{ marginTop: 10, fontSize: 12 }}
            >
              <StatusBadge status={revoked.status} />
              <div className="adm-help" style={{ marginTop: 4 }}>{expansionCopy.text("revoked ")}{expansionCopy.text(fmt(revoked.revokedAtUtc))}
                {expansionCopy.text(revoked.revokedReason ? ` · ${revoked.revokedReason}` : "")}
              </div>
            </div>
          ) : null)}
        </Card>

        <Card
          variant="admin"
          padding="comfortable"
          title={expansionCopy.text("Stale session reconcile")}
          data-identity-reconcile-stale-panel
        >
          <p className="adm-help" style={{ marginTop: 0 }}>{expansionCopy.text("Revokes sessions idle beyond the workspace threshold and clears abandoned sign-in attempts.")}</p>
          <Button
            variant="secondary"
            size="sm"
            data-identity-reconcile-stale
            disabled={staleBusy}
            loading={staleBusy}
            onClick={() => void reconcileStale()}
          >{expansionCopy.text("Run stale reconcile")}</Button>
          {expansionCopy.text(staleFailure ? (
            <div
              data-identity-reconcile-stale-failure={staleFailure.kind}
              className="adm-help" style={{ marginTop: 8, color: "var(--danger-strong)" }}
            >
              {staleFailure.message}
            </div>
          ) : null)}
          {expansionCopy.text(staleResult ? (
            <ul
              data-identity-reconcile-stale-result
              className="adm-help" style={{ marginTop: 10, paddingInlineStart: 18 }}
            >
              <li>{staleResult.sessions.scanned}{expansionCopy.text(" sessions scanned")}</li>
              <li>{staleResult.sessions.staleDetected}{expansionCopy.text(" found stale")}</li>
              <li>{staleResult.sessions.swept}{expansionCopy.text(" revoked")}</li>
              {expansionCopy.text(staleResult.callbackAttempts.skipped ? (
                <li data-identity-reconcile-scheduler-only>{expansionCopy.text("Abandoned sign-in attempts: ")}{SCHEDULER_ONLY_COPY}
                </li>
              ) : (
                <li>
                  {staleResult.callbackAttempts.swept}{expansionCopy.text(" abandoned sign-in attempts cleared")}</li>
              ))}
            </ul>
          ) : null)}
        </Card>

        <Card
          variant="admin"
          padding="comfortable"
          title={expansionCopy.text("Runtime reconcile")}
          data-identity-reconcile-runtime-panel
        >
          <p className="adm-help" style={{ marginTop: 0 }}>{expansionCopy.text("Recomputes session risk, decays stale trusted devices, releases elapsed quarantines. Platform clean-up runs on the scheduler.")}</p>
          <Button
            variant="secondary"
            size="sm"
            data-identity-reconcile-runtime
            disabled={runtimeBusy}
            loading={runtimeBusy}
            onClick={() => void reconcileRuntime()}
          >{expansionCopy.text("Run runtime reconcile")}</Button>
          {expansionCopy.text(runtimeFailure ? (
            <div
              data-identity-reconcile-runtime-failure={runtimeFailure.kind}
              className="adm-help" style={{ marginTop: 8, color: "var(--danger-strong)" }}
            >
              {runtimeFailure.message}
            </div>
          ) : null)}
          {expansionCopy.text(runtimeResult ? (
            <ul
              data-identity-reconcile-runtime-result
              className="adm-help" style={{ marginTop: 10, paddingInlineStart: 18 }}
            >
              <li>
                {runtimeResult.risk.recomputed}{expansionCopy.text(" of ")}{runtimeResult.risk.scanned}{expansionCopy.text(" ")}{expansionCopy.text("sessions re-scored (")}{runtimeResult.risk.highRiskCount}{expansionCopy.text(" high risk,")}{expansionCopy.text(" ")}
                {runtimeResult.risk.escalatedToQuarantine}{expansionCopy.text(" quarantined)")}</li>
              <li>
                {runtimeResult.decay.decayed}{expansionCopy.text(" trusted devices decayed,")}{expansionCopy.text(" ")}
                {runtimeResult.decay.autoInvalidated}{expansionCopy.text(" invalidated")}</li>
              <li>{runtimeResult.releases.released}{expansionCopy.text(" quarantines released")}</li>
              {expansionCopy.text(runtimeResult.geo.skipped ? (
                <li data-identity-reconcile-scheduler-only>{expansionCopy.text("Geo cache: ")}{SCHEDULER_ONLY_COPY}
                </li>
              ) : (
                <li>{expansionCopy.text("geo cache: ")}{runtimeResult.geo.swept}{expansionCopy.text(" expired entries removed,")}{expansionCopy.text(" ")}
                  {expansionCopy.text(runtimeResult.geo.remaining ?? 0)}{expansionCopy.text(" remaining")}</li>
              ))}
            </ul>
          ) : null)}
        </Card>
      </div>
    </PageSection>
  );
}
