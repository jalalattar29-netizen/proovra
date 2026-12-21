"use client";
import {useClosureCopy} from "../../../lib/closure-copy/use-closure-copy";

/**
 * PHASE 12 — VERTICAL B (OPERATIONS_INTELLIGENCE).
 *
 * Operational workflow actions, INSIDE the existing Command Center.
 *
 * This is deliberately not a separate "workflow dashboard": operational
 * pressure and the actions that relieve it belong on the same surface,
 * or operators end up triaging in one place and acting in another.
 *
 * What it wires:
 *   GET  /v1/ops/workflows                     — list + server projection
 *   GET  /v1/ops/workflows/:id                 — detail + history
 *   POST /v1/ops/workflows/:id/{start,assign,escalate,mitigation,
 *        resolve,suppress,reopen,schedule-retry}
 *   POST /v1/ops/bulk-actions                  — multi-select fan-out
 *   GET  /v1/ops/causality/chains{,/:id}       — "why is this happening"
 *
 * Contract with the server:
 *   * ACTION AVAILABILITY IS NOT A CLIENT DECISION. Every button's
 *     enabled/disabled state comes from `workflow.projection.actions[]`,
 *     which the API computes from the caller's capability decision plus
 *     the row's state machine. There is no role string anywhere in this
 *     file.
 *   * Every mutation echoes `expectedVersion` (the row's
 *     `updatedAtUtc`). A 409 means the board moved underneath the
 *     operator — we say so and refresh, we do not retry blindly.
 *   * Every mutation carries an `idempotencyKey` so a dropped response
 *     never turns into a double-apply on retry.
 *   * Nothing is marked done optimistically. State only changes after
 *     the server returns the refreshed projection.
 *
 * Denial is a first-class state. When the projection says
 * `canAct: false` we render WHY, not an empty toolbar and not a zero.
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";

import { identifierLabel } from "@proovra/shared";

import { apiFetch } from "../../../lib/api";
import { formatUserDateTime } from "../../../lib/date";
import { toSafeUserError } from "../../../lib/feedback/toSafeUserError";
import { useTenantGuard } from "../../../lib/platform-context";
import { useConfirmAction } from "../../ui/ConfirmActionModal";
import { StepUpModal, useStepUpAction } from "../../identity-security/StepUpModal";

// ---------------------------------------------------------------------------
// Server projection types — mirrors workflow-actions.service.ts
// ---------------------------------------------------------------------------

type WorkflowActionKey =
  | "start"
  | "assign"
  | "escalate"
  | "mitigation"
  | "resolve"
  | "suppress"
  | "reopen"
  | "schedule-retry";

type ActionUnavailableReason =
  | "CAPABILITY_REQUIRED"
  | "TERMINAL_STATE"
  | "NOT_RESOLVED_OR_SUPPRESSED"
  | "ALREADY_IN_PROGRESS";

type ActionAvailability = {
  action: WorkflowActionKey;
  label: string;
  available: boolean;
  reason: ActionUnavailableReason | null;
  permission: string;
  requiresStepUp: boolean;
  destructive: boolean;
};

type WorkflowRow = {
  id: string;
  teamId: string;
  workflowKey: string;
  workflowType: string;
  status: string;
  severity: string;
  priority: string;
  title: string;
  safeSummary: string;
  assignedOwnerUserId: string | null;
  escalationLevel: number;
  retryCount: number;
  nextRetryAtUtc: string | null;
  mitigationSummary: string | null;
  resolutionSummary: string | null;
  dueAtUtc: string | null;
  resolvedAtUtc: string | null;
  caseId: string | null;
  evidenceId: string | null;
  queueName: string | null;
  updatedAtUtc: string;
  projection: {
    version: string;
    canAct: boolean;
    actions: ActionAvailability[];
  };
};

type WorkflowListResponse = {
  workflows: WorkflowRow[];
  canAct: boolean;
  denialReason: string | null;
};

type CausalityChain = {
  id: string;
  title: string;
  summary: string;
  rootCauseType: string;
  severity: string;
  linkedWorkflowIds: string[];
  lastSeenAtUtc: string;
};

type BulkItemResult = {
  id: string;
  targetType: string;
  targetId: string;
  status: "PENDING" | "COMPLETED" | "FAILED" | "SKIPPED";
  errorCode: string | null;
};

/** Per-row outcome. Never a single global banner. */
type RowResult = {
  tone: "success" | "error" | "info";
  message: string;
};

/** GET /v1/ops/causality/chains/:id — the drill-down projection. */
type CausalityChainDetail = {
  chain: {
    id: string;
    title: string;
    summary: string;
    rootCauseType: string;
    severity: string;
    status: string;
    linkedIncidentIds: string[];
    linkedWorkflowIds: string[];
    linkedCaseIds: string[];
    linkedEvidenceIds: string[];
    startAtUtc: string;
    lastSeenAtUtc: string;
    resolvedAtUtc: string | null;
  };
  linkedWorkflows: Array<{ id: string; title: string; status: string; severity: string }>;
};

type LoadState =
  | { kind: "loading" }
  | {
      kind: "ready";
      data: WorkflowListResponse;
      chains: CausalityChain[];
      /** A failed chain read is stated, never shown as "no causes". */
      chainsFailed: boolean;
    }
  | { kind: "denied"; reason: string }
  | { kind: "error"; message: string };

// ---------------------------------------------------------------------------
// Bounded copy for server reason codes. The client never invents a reason.
// ---------------------------------------------------------------------------

const REASON_COPY: Record<ActionUnavailableReason, string> = {
  CAPABILITY_REQUIRED:
    "Your role in this workspace cannot take operational actions.",
  TERMINAL_STATE: "This workflow is already closed.",
  NOT_RESOLVED_OR_SUPPRESSED:
    "Only a resolved or suppressed workflow can be reopened.",
  ALREADY_IN_PROGRESS: "This workflow is already in progress.",
};

/**
 * Actions that need an operator-supplied value. Everything else is a
 * single click.
 */
const ACTIONS_NEEDING_INPUT: ReadonlySet<WorkflowActionKey> = new Set([
  "assign",
  "mitigation",
  "resolve",
  "schedule-retry",
]);

const BULK_ACTION_FOR: Partial<Record<WorkflowActionKey, string>> = {
  escalate: "BULK_ESCALATE_WORKFLOWS",
  resolve: "BULK_RESOLVE_WORKFLOWS",
  mitigation: "BULK_ADD_MITIGATION",
  "schedule-retry": "BULK_SCHEDULE_RETRY",
};

function newIdempotencyKey(): string {
  const rand =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `cc-wf-${rand}`;
}

// ---------------------------------------------------------------------------
// Section
// ---------------------------------------------------------------------------

export function WorkflowOperationsSection({
  teamId,
}: {
  teamId: string | null;
}) {
  const closureCopy = useClosureCopy();
  const guard = useTenantGuard();
  const stepUp = useStepUpAction({ teamId });
  const { confirm } = useConfirmAction();

  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [rowResults, setRowResults] = useState<Record<string, RowResult>>({});
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [bulkItems, setBulkItems] = useState<BulkItemResult[] | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [openChainKey, setOpenChainKey] = useState<string | null>(null);
  const causalityIdBase = useId();
  const inputRef = useRef<Record<string, string>>({});

  // -------------------------------------------------------------------------
  // Server projection load. Refreshing from the server after EVERY
  // mutation is what keeps availability honest — the client never
  // patches a row locally.
  // -------------------------------------------------------------------------
  const load = useCallback(async () => {
    if (!teamId) return;
    const stamp = guard.stamp();
    try {
      const [list, chainRes] = await Promise.all([
        apiFetch(
          `/v1/ops/workflows?teamId=${encodeURIComponent(teamId)}&limit=50`,
          { method: "GET" },
        ) as Promise<WorkflowListResponse>,
        apiFetch(
          `/v1/ops/causality/chains?teamId=${encodeURIComponent(teamId)}&limit=6`,
          { method: "GET" },
        ).catch(() => null) as Promise<{
          chains: CausalityChain[];
        } | null>,
      ]);
      if (guard.isStale(stamp)) return;
      setState({
        kind: "ready",
        data: list,
        chains: chainRes?.chains ?? [],
        chainsFailed: chainRes === null,
      });
    } catch (err) {
      if (guard.isStale(stamp)) return;
      const safe = toSafeUserError(err, {
        message: "Unable to load operational workflows.",
      });
      const code = (err as { code?: string; statusCode?: number }).code;
      if (code === "permission_denied" || code === "PERMISSION_DENIED") {
        setState({
          kind: "denied",
          reason:
            "You do not have permission to view operational workflows in this workspace.",
        });
        return;
      }
      setState({ kind: "error", message: safe.message });
    }
  }, [guard, teamId]);

  useEffect(() => {
    if (!teamId) return;
    setState({ kind: "loading" });
    void load();
  }, [teamId, load]);

  const workflows = state.kind === "ready" ? state.data.workflows : [];

  const chainsByWorkflow = useMemo(() => {
    const map = new Map<string, CausalityChain[]>();
    if (state.kind !== "ready") return map;
    for (const chain of state.chains) {
      for (const wid of chain.linkedWorkflowIds ?? []) {
        map.set(wid, [...(map.get(wid) ?? []), chain]);
      }
    }
    return map;
  }, [state]);

  const setRowResult = useCallback((id: string, result: RowResult | null) => {
    setRowResults((prev) => {
      const next = { ...prev };
      if (result === null) delete next[id];
      else next[id] = result;
      return next;
    });
  }, []);

  // -------------------------------------------------------------------------
  // Single-workflow action.
  // -------------------------------------------------------------------------
  const runAction = useCallback(
    async (workflow: WorkflowRow, availability: ActionAvailability) => {
      if (!teamId || !availability.available) return;
      const key = `${availability.action}:${workflow.id}`;

      if (availability.destructive) {
        const ok = await confirm({
          title: closureCopy.text(`${availability.label} this workflow?`),
          description: closureCopy.text(`"${workflow.title}" will move out of its current state (${workflow.status}). The change is recorded in the operational history.`),
          confirmLabel: availability.label,
          tone: "warning",
        });
        if (!ok) return;
      }

      const payload: Record<string, unknown> = {
        teamId,
        // Optimistic-concurrency token straight from the read projection.
        expectedVersion: workflow.projection.version,
        idempotencyKey: newIdempotencyKey(),
      };
      const typed = (inputRef.current[key] ?? "").trim();
      if (availability.action === "assign") {
        if (!typed) {
          setRowResult(workflow.id, {
            tone: "error",
            message: "Enter the user id of the operator to assign.",
          });
          return;
        }
        payload.assigneeUserId = typed;
      }
      if (availability.action === "mitigation") {
        if (!typed) {
          setRowResult(workflow.id, {
            tone: "error",
            message: "A mitigation note is required.",
          });
          return;
        }
        payload.note = typed;
      }
      if (availability.action === "resolve" && typed) payload.note = typed;
      if (availability.action === "schedule-retry") {
        if (!typed) {
          setRowResult(workflow.id, {
            tone: "error",
            message: "Enter the retry time (ISO 8601).",
          });
          return;
        }
        const parsed = new Date(typed);
        if (Number.isNaN(parsed.getTime())) {
          setRowResult(workflow.id, {
            tone: "error",
            message: "That retry time is not a valid date.",
          });
          return;
        }
        payload.nextRetryAtUtc = parsed.toISOString();
      }

      setBusyKey(key);
      setRowResult(workflow.id, null);
      const stamp = guard.stamp();
      try {
        const res = (await stepUp.runStepUpAction(async (headers) =>
          apiFetch(
            `/v1/ops/workflows/${encodeURIComponent(workflow.id)}/${availability.action}`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                ...(headers ?? {}),
              },
              body: JSON.stringify(payload),
            },
          ),
        )) as { applied: boolean; idempotentReplay: boolean };
        if (guard.isStale(stamp)) return;
        setRowResult(workflow.id, {
          tone: "success",
          message: res.idempotentReplay
            ? `${availability.label} was already recorded — nothing was applied twice.`
            : `${availability.label} applied.`,
        });
        inputRef.current[key] = "";
        // Refresh from the SERVER projection. Never patch locally.
        await load();
      } catch (err) {
        if (guard.isStale(stamp)) return;
        const e = err as { code?: string; details?: { code?: string } };
        if (e.code === "STEP_UP_CANCEL") {
          setRowResult(workflow.id, {
            tone: "info",
            message: "Verification cancelled — nothing changed.",
          });
          return;
        }
        const errorCode =
          (err as { body?: { error?: { code?: string } } })?.body?.error?.code ??
          e.details?.code ??
          e.code;
        if (errorCode === "stale_workflow_state") {
          setRowResult(workflow.id, {
            tone: "error",
            message:
              "This workflow changed while you were looking at it. Nothing was applied — refreshing.",
          });
          await load();
          return;
        }
        setRowResult(workflow.id, {
          tone: "error",
          message: toSafeUserError(err, {
            message: `Could not ${availability.label.toLowerCase()} this workflow.`,
          }).message,
        });
      } finally {
        setBusyKey(null);
      }
    },
    [confirm, guard, load, setRowResult, stepUp, teamId, closureCopy],
  );

  // -------------------------------------------------------------------------
  // Bulk fan-out. The server returns per-item outcomes; we render which
  // rows moved and which did not.
  // -------------------------------------------------------------------------
  const runBulk = useCallback(
    async (action: WorkflowActionKey) => {
      const actionType = BULK_ACTION_FOR[action];
      if (!teamId || !actionType || selected.size === 0) return;
      const targetIds = [...selected];
      const ok = await confirm({
        title: closureCopy.text(`Apply "${action}" to ${targetIds.length} workflow${targetIds.length === 1 ? "" : "s"}?`),
        description:
          closureCopy.text("Each target is evaluated individually against your permissions — the bulk runner is a fan-out, not a bypass. You will see a per-row outcome."),
        confirmLabel: closureCopy.text("Run bulk action"),
        tone: "warning",
      });
      if (!ok) return;

      const payload: Record<string, unknown> = {
        teamId,
        actionType,
        targetIds,
        idempotencyKey: newIdempotencyKey(),
      };
      const note = (inputRef.current["bulk:note"] ?? "").trim();
      if (actionType === "BULK_ADD_MITIGATION") {
        if (!note) {
          setBulkItems(null);
          setRowResult("__bulk__", {
            tone: "error",
            message: "A mitigation note is required for a bulk mitigation.",
          });
          return;
        }
        payload.note = note;
      }
      if (actionType === "BULK_SCHEDULE_RETRY") {
        const when = new Date(
          (inputRef.current["bulk:retry"] ?? "").trim() || "invalid",
        );
        if (Number.isNaN(when.getTime())) {
          setRowResult("__bulk__", {
            tone: "error",
            message: "Enter a valid retry time (ISO 8601) for the bulk retry.",
          });
          return;
        }
        payload.nextRetryAtUtc = when.toISOString();
      }

      setBusyKey("bulk");
      setRowResult("__bulk__", null);
      const stamp = guard.stamp();
      try {
        const res = (await stepUp.runStepUpAction(async (headers) =>
          apiFetch(`/v1/ops/bulk-actions`, {
            method: "POST",
            headers: { "Content-Type": "application/json", ...(headers ?? {}) },
            body: JSON.stringify(payload),
          }),
        )) as {
          run: { succeeded: number; failed: number; skipped: number };
          items: BulkItemResult[];
          idempotentReplay: boolean;
        };
        if (guard.isStale(stamp)) return;
        setBulkItems(res.items ?? []);
        setRowResult("__bulk__", {
          tone: res.run.failed > 0 ? "error" : "success",
          message: res.idempotentReplay
            ? "This bulk run was already recorded — the original outcome is shown."
            : `${res.run.succeeded} applied · ${res.run.skipped} skipped · ${res.run.failed} failed.`,
        });
        setSelected(new Set());
        await load();
      } catch (err) {
        if (guard.isStale(stamp)) return;
        if ((err as { code?: string }).code === "STEP_UP_CANCEL") {
          setRowResult("__bulk__", {
            tone: "info",
            message: "Verification cancelled — no workflow was changed.",
          });
          return;
        }
        setRowResult("__bulk__", {
          tone: "error",
          message: toSafeUserError(err, {
            message: "The bulk action could not be started.",
          }).message,
        });
      } finally {
        setBusyKey(null);
      }
    },
    [confirm, guard, load, selected, setRowResult, stepUp, teamId, closureCopy],
  );

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------

  if (!teamId) return null;

  return (
    <section data-closure-ui={closureCopy.locale} className="ec-section" data-cc-workflow-operations>
      <StepUpModal control={stepUp} />
      <div className="ec-section-header">
        <div className="ec-section-kicker">{closureCopy.text("Workflow Operations")}</div>
        <h2 className="ec-section-title">
          {state.kind === "ready"
            ? closureCopy.text(`${state.data.workflows.length} operational workflow${state.data.workflows.length === 1 ? "" : "s"}`)
            : closureCopy.text("Operational workflows")}
        </h2>
      </div>

      <div className="ec-section-body">
        {state.kind === "loading" ? (
          <p className="ec-section-note" data-cc-workflow-state="loading">{closureCopy.text("Loading operational workflows…")}</p>
        ) : null}

        {state.kind === "denied" ? (
          <div className="ec-empty" data-cc-workflow-state="denied">
            <strong>{closureCopy.text("Access restricted")}</strong>
            <p className="ec-empty-hint">{state.reason}</p>
          </div>
        ) : null}

        {state.kind === "error" ? (
          <div className="ec-empty" data-cc-workflow-state="error">
            <strong>{closureCopy.text("Workflows unavailable")}</strong>
            <p className="ec-empty-hint">{state.message}</p>
            <button
              type="button"
              onClick={() => void load()}
              data-cc-workflow-retry
            >{closureCopy.text("Try again")}</button>
          </div>
        ) : null}

        {state.kind === "ready" && !state.data.canAct ? (
          // DENIAL IS NOT ZERO. The list still renders; the toolbar
          // explains why it is inert.
          <p
            className="ec-section-note"
            data-cc-workflow-state="read-only"
            data-cc-workflow-denial={state.data.denialReason ?? "none"}
          >{closureCopy.text("You can see operational pressure in this workspace but cannot act on it. Taking workflow actions needs an operations role.")}</p>
        ) : null}

        {state.kind === "ready" && workflows.length === 0 ? (
          <div className="ec-empty" data-cc-workflow-state="empty">
            <strong>{closureCopy.text("No operational workflows open")}</strong>
            <p className="ec-empty-hint">{closureCopy.text("Workflows are generated from real incidents and correlations. An empty list means nothing in this workspace currently needs operator action — it is not a failed read.")}</p>
          </div>
        ) : null}

        {state.kind === "ready" && state.chainsFailed ? (
          <p className="ec-section-note" role="alert" data-cc-causality-list-error>{closureCopy.text("Causes could not be loaded, so workflows below show no \"Why\" explanation. This is a failed read, not an absence of causes.")}</p>
        ) : null}

        {state.kind === "ready" && workflows.length > 0 ? (
          <>
            {/* Bulk toolbar — only meaningful once rows are selected. */}
            <div className="ec-subsection" data-cc-workflow-bulk>
              <div className="ec-subsection-head">
                <h3 className="ec-subsection-title">{closureCopy.text("Bulk actions · ")}{selected.size}{closureCopy.text(" selected")}</h3>
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <input
                  className="cc-input"
                  placeholder={closureCopy.text("Mitigation note")}
                  aria-label={closureCopy.text("Bulk mitigation note")}
                  defaultValue=""
                  onChange={(e) => {
                    inputRef.current["bulk:note"] = e.target.value;
                  }}
                  data-cc-workflow-bulk-note
                />
                <input
                  className="cc-input"
                  placeholder={closureCopy.text("Retry time, e.g. 2026-11-05T09:00:00Z")}
                  aria-label={closureCopy.text("Bulk retry time")}
                  defaultValue=""
                  onChange={(e) => {
                    inputRef.current["bulk:retry"] = e.target.value;
                  }}
                  data-cc-workflow-bulk-retry
                />
                {(
                  ["escalate", "mitigation", "resolve", "schedule-retry"] as const
                ).map((action) => (
                  <button
                    key={action}
                    type="button"
                    className="ec-chip"
                    disabled={
                      selected.size === 0 ||
                      busyKey === "bulk" ||
                      !state.data.canAct
                    }
                    onClick={() => void runBulk(action)}
                    data-cc-workflow-bulk-action={action}
                  >
                    {busyKey === "bulk" ? closureCopy.text("Working…") : closureCopy.text(`Bulk ${action}`)}
                  </button>
                ))}
              </div>
              {rowResults["__bulk__"] ? (
                <p
                  className="ec-section-note"
                  data-cc-workflow-bulk-result={rowResults["__bulk__"].tone}
                >
                  {rowResults["__bulk__"].message}
                </p>
              ) : null}
              {bulkItems && bulkItems.length > 0 ? (
                <ul className="ec-telemetry-list" data-cc-workflow-bulk-items>
                  {bulkItems.map((item) => (
                    <li
                      key={item.id}
                      className="ec-telemetry-row"
                      data-cc-bulk-item-status={item.status}
                      data-cc-bulk-item-target={item.targetId}
                    >
                      <span className="ec-telemetry-label">
                        {item.targetId.slice(0, 8)}{closureCopy.text("…")}</span>
                      <span className="ec-chip">{closureCopy.text(identifierLabel(item.status))}</span>
                      {item.errorCode ? (
                        <span className="ec-chip-faint">{item.errorCode}</span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>

            <ul className="ec-telemetry-list" data-cc-workflow-list>
              {workflows.map((wf) => {
                const chains = chainsByWorkflow.get(wf.id) ?? [];
                const result = rowResults[wf.id];
                const isExpanded = expandedId === wf.id;
                return (
                  <li data-closure-ui={closureCopy.locale}
                    key={wf.id}
                    className="ec-telemetry-row"
                    tabIndex={-1}
                    data-cc-workflow-id={wf.id}
                    data-cc-workflow-status={wf.status}
                    data-cc-workflow-severity={wf.severity}
                  >
                    <div className="ec-telemetry-row-main">
                      <label style={{ display: "inline-flex", gap: 6 }}>
                        <input
                          type="checkbox"
                          className="app-checkbox"
                          checked={selected.has(wf.id)}
                          disabled={!state.data.canAct}
                          onChange={(e) => {
                            setSelected((prev) => {
                              const next = new Set(prev);
                              if (e.target.checked) next.add(wf.id);
                              else next.delete(wf.id);
                              return next;
                            });
                          }}
                          aria-label={closureCopy.text(`Select ${wf.title}`)}
                          data-cc-workflow-select={wf.id}
                        />
                        <span className="ec-telemetry-label">{wf.title}</span>
                      </label>
                      <span className="ec-chip">{closureCopy.text(identifierLabel(wf.status))}</span>
                      <span className="ec-chip-faint">{closureCopy.text(identifierLabel(wf.severity))}</span>
                      <span className="ec-chip-faint">{closureCopy.text(identifierLabel(wf.priority))}</span>
                    </div>
                    <div className="ec-telemetry-meta">
                      <span>{wf.safeSummary}</span>
                      {wf.escalationLevel > 0 ? (
                        <span className="ec-chip">{closureCopy.text("escalation ")}{wf.escalationLevel}
                        </span>
                      ) : null}
                      {wf.retryCount > 0 ? (
                        <span className="ec-chip-faint">
                          {wf.retryCount}{closureCopy.text(" retries")}</span>
                      ) : null}
                      {wf.assignedOwnerUserId ? (
                        <span className="ec-chip-faint">{closureCopy.text("owner ")}{wf.assignedOwnerUserId.slice(0, 8)}{closureCopy.text("…")}</span>
                      ) : (
                        <span className="ec-chip-faint">{closureCopy.text("unassigned")}</span>
                      )}
                    </div>

                    {chains.length > 0 ? (
                      <div className="ec-coord-explanation" data-cc-workflow-causality>
                        {chains.map((c) => {
                          const chainKey = `${wf.id}:${c.id}`;
                          const open = openChainKey === chainKey;
                          const panelId = `${causalityIdBase}-${wf.id}-${c.id}`;
                          return (
                            <div data-closure-ui={closureCopy.locale} key={c.id}>
                              <button
                                type="button"
                                className="ec-chip-faint"
                                aria-expanded={open}
                                aria-controls={panelId}
                                onClick={() => setOpenChainKey(open ? null : chainKey)}
                                data-cc-causality-toggle={c.id}
                                style={{ textAlign: "left", whiteSpace: "normal", overflowWrap: "anywhere" }}
                              >{closureCopy.text("Why: ")}{c.summary}
                              </button>
                              {open ? (
                                <div id={panelId}>
                                  <CausalityChainDrilldown
                                    key={`${teamId}:${c.id}`}
                                    teamId={teamId}
                                    chainId={c.id}
                                    visibleWorkflowIds={workflows.map((w) => w.id)}
                                  />
                                </div>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                    ) : null}

                    {/* Action row. Availability is 100% server-decided. */}
                    <div
                      style={{ display: "flex", gap: 6, flexWrap: "wrap" }}
                      data-cc-workflow-actions
                    >
                      {wf.projection.actions.map((a) => {
                        const key = `${a.action}:${wf.id}`;
                        return (
                          <span data-closure-ui={closureCopy.locale} key={a.action} style={{ display: "inline-flex", gap: 4 }}>
                            {a.available && ACTIONS_NEEDING_INPUT.has(a.action) ? (
                              <input
                                aria-label={closureCopy.text(`${a.label} value`)}
                                placeholder={
                                  a.action === "assign"
                                    ? closureCopy.text("assignee user id")
                                    : a.action === "schedule-retry"
                                      ? closureCopy.text("ISO 8601")
                                      : closureCopy.text("note")
                                }
                                defaultValue=""
                                onChange={(e) => {
                                  inputRef.current[key] = e.target.value;
                                }}
                                data-cc-workflow-action-input={a.action}
                              />
                            ) : null}
                            <button
                              type="button"
                              className="ec-chip"
                              disabled={!a.available || busyKey === key}
                              title={
                                a.reason ? closureCopy.text(REASON_COPY[a.reason]) : undefined
                              }
                              onClick={() => void runAction(wf, a)}
                              data-cc-workflow-action={a.action}
                              data-cc-workflow-action-available={
                                a.available ? "true" : "false"
                              }
                              data-cc-workflow-action-reason={a.reason ?? ""}
                              data-cc-workflow-action-stepup={
                                a.requiresStepUp ? "true" : "false"
                              }
                            >
                              {busyKey === key ? closureCopy.text("Working…") : a.label}
                              {a.requiresStepUp ? " ✓" : ""}
                            </button>
                          </span>
                        );
                      })}
                      <button
                        type="button"
                        className="ec-chip-faint"
                        onClick={() =>
                          setExpandedId(isExpanded ? null : wf.id)
                        }
                        data-cc-workflow-expand={wf.id}
                      >
                        {isExpanded ? closureCopy.text("Hide history") : closureCopy.text("History")}
                      </button>
                    </div>

                    {/* Per-row outcome — never one global banner. */}
                    {result ? (
                      <p
                        className="ec-section-note"
                        data-cc-workflow-row-result={result.tone}
                        data-cc-workflow-row-result-id={wf.id}
                      >
                        {result.message}
                      </p>
                    ) : null}

                    {isExpanded ? (
                      <WorkflowHistory teamId={teamId} workflowId={wf.id} />
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </>
        ) : null}
      </div>

      <div className="ec-section-foot">{closureCopy.text("Action availability is resolved by the server from your workspace permissions and each workflow's state — this surface renders that decision, it does not make it.")}</div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Causality drill-down — GET /v1/ops/causality/chains/:id (read-only)
// ---------------------------------------------------------------------------

function CausalityChainDrilldown({
  teamId,
  chainId,
  visibleWorkflowIds,
}: {
  teamId: string;
  chainId: string;
  visibleWorkflowIds: ReadonlyArray<string>;
}) {
  const closureCopy = useClosureCopy();
  const guard = useTenantGuard();
  const [state, setState] = useState<
    | { kind: "loading" }
    | { kind: "ready"; data: CausalityChainDetail }
    | { kind: "missing" }
    | { kind: "denied" }
    | { kind: "error"; message: string }
  >({ kind: "loading" });
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const stamp = guard.stamp();
    setState({ kind: "loading" });
    apiFetch(
      `/v1/ops/causality/chains/${encodeURIComponent(chainId)}?teamId=${encodeURIComponent(teamId)}`,
      { method: "GET" },
    )
      .then((res: CausalityChainDetail) => {
        if (cancelled || guard.isStale(stamp)) return;
        setState({ kind: "ready", data: res });
      })
      .catch((err: unknown) => {
        if (cancelled || guard.isStale(stamp)) return;
        const e = err as { statusCode?: number; code?: string };
        if (e.statusCode === 404 || e.code === "chain_not_found") {
          setState({ kind: "missing" });
          return;
        }
        if (e.statusCode === 403) {
          setState({ kind: "denied" });
          return;
        }
        setState({
          kind: "error",
          message: toSafeUserError(err, {
            message: "The cause could not be loaded.",
          }).message,
        });
      });
    return () => {
      cancelled = true;
    };
  }, [guard, teamId, chainId, revision]);

  if (state.kind === "loading") {
    return <p data-closure-ui={closureCopy.locale} className="ec-section-note" role="status">{closureCopy.text("Loading the cause…")}</p>;
  }
  if (state.kind === "missing") {
    return (
      <p data-closure-ui={closureCopy.locale} className="ec-section-note" role="alert" data-cc-causality-missing>{closureCopy.text("This cause is no longer recorded in this workspace. Refresh the workflows.")}</p>
    );
  }
  if (state.kind === "denied") {
    return (
      <p data-closure-ui={closureCopy.locale} className="ec-section-note" role="alert" data-cc-causality-denied>{closureCopy.text("You do not have access to this cause in this workspace.")}</p>
    );
  }
  if (state.kind === "error") {
    return (
      <p data-closure-ui={closureCopy.locale} className="ec-section-note" role="alert" data-cc-causality-error>
        {state.message}{" "}
        <button type="button" onClick={() => setRevision((v) => v + 1)}>{closureCopy.text("Try again")}</button>
      </p>
    );
  }
  const { chain, linkedWorkflows } = state.data;
  const focusRow = (id: string) => {
    const row = Array.from(
      document.querySelectorAll<HTMLElement>("[data-cc-workflow-id]"),
    ).find((el) => el.getAttribute("data-cc-workflow-id") === id);
    row?.scrollIntoView?.({ block: "center" });
    row?.focus();
  };
  return (
    <div data-closure-ui={closureCopy.locale} data-cc-causality-detail={chain.id} style={{ overflowWrap: "anywhere", minWidth: 0 }}>
      <h4 style={{ margin: "6px 0 4px" }}>{chain.title}</h4>
      <p style={{ margin: "0 0 6px" }}>{chain.summary}</p>
      <dl style={{ display: "flex", flexWrap: "wrap", gap: "4px 16px", margin: 0 }}>
        <div><dt>{closureCopy.text("Root cause")}</dt><dd>{closureCopy.text(identifierLabel(chain.rootCauseType))}</dd></div>
        <div><dt>{closureCopy.text("Severity")}</dt><dd>{closureCopy.text(identifierLabel(chain.severity))}</dd></div>
        <div><dt>{closureCopy.text("Status")}</dt><dd>{closureCopy.text(identifierLabel(chain.status))}</dd></div>
        <div><dt>{closureCopy.text("Started")}</dt><dd><time dateTime={chain.startAtUtc}>{formatUserDateTime(chain.startAtUtc)}</time></dd></div>
        <div><dt>{closureCopy.text("Last seen")}</dt><dd><time dateTime={chain.lastSeenAtUtc}>{formatUserDateTime(chain.lastSeenAtUtc)}</time></dd></div>
        <div>
          <dt>{closureCopy.text("Resolved")}</dt>
          <dd>{chain.resolvedAtUtc ? <time dateTime={chain.resolvedAtUtc}>{formatUserDateTime(chain.resolvedAtUtc)}</time> : closureCopy.text("Not resolved")}</dd>
        </div>
        <div><dt>{closureCopy.text("Linked incidents")}</dt><dd>{chain.linkedIncidentIds.length}</dd></div>
        <div><dt>{closureCopy.text("Linked cases")}</dt><dd>{chain.linkedCaseIds.length}</dd></div>
        <div><dt>{closureCopy.text("Linked evidence")}</dt><dd>{chain.linkedEvidenceIds.length}</dd></div>
      </dl>
      <p style={{ margin: "6px 0 2px" }}>{closureCopy.text("Workflows with this cause")}</p>
      {linkedWorkflows.length === 0 ? (
        <p className="ec-section-note">{closureCopy.text("No linked workflow is visible in this workspace.")}</p>
      ) : (
        <ul className="ec-coord-list" data-cc-causality-workflows>
          {linkedWorkflows.map((w) => (
            <li key={w.id} className="ec-coord-row">
              {visibleWorkflowIds.includes(w.id) ? (
                <button type="button" className="ec-chip-faint" onClick={() => focusRow(w.id)}>{closureCopy.text("Go to ")}{w.title}
                </button>
              ) : (
                <span>{w.title}{closureCopy.text(" (not in the current list)")}</span>
              )}
              <span className="ec-chip-faint">{closureCopy.text(identifierLabel(w.status))}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="ec-section-note" style={{ margin: "4px 0 0" }}>{closureCopy.text("Cause ID ")}<code data-identifier>{chain.id}</code>
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// History drawer — GET /v1/ops/workflows/:id
// ---------------------------------------------------------------------------

type HistoryEvent = {
  id: string;
  eventType: string;
  actorUserId: string | null;
  fromStatus: string | null;
  toStatus: string | null;
  summary: string;
  occurredAtUtc: string;
};

function WorkflowHistory({
  teamId,
  workflowId,
}: {
  teamId: string;
  workflowId: string;
}) {
  const closureCopy = useClosureCopy();
  const guard = useTenantGuard();
  const [state, setState] = useState<
    | { kind: "loading" }
    | { kind: "ready"; events: HistoryEvent[] }
    | { kind: "error"; message: string }
  >({ kind: "loading" });

  useEffect(() => {
    let cancelled = false;
    const stamp = guard.stamp();
    apiFetch(
      `/v1/ops/workflows/${encodeURIComponent(workflowId)}?teamId=${encodeURIComponent(teamId)}`,
      { method: "GET" },
    )
      .then((res: { history: HistoryEvent[] }) => {
        if (cancelled || guard.isStale(stamp)) return;
        setState({ kind: "ready", events: res.history ?? [] });
      })
      .catch((err) => {
        if (cancelled || guard.isStale(stamp)) return;
        setState({
          kind: "error",
          message: toSafeUserError(err, {
            message: "Unable to load this workflow's history.",
          }).message,
        });
      });
    return () => {
      cancelled = true;
    };
  }, [guard, teamId, workflowId]);

  if (state.kind === "loading") {
    return <p data-closure-ui={closureCopy.locale} className="ec-section-note">{closureCopy.text("Loading history…")}</p>;
  }
  if (state.kind === "error") {
    return <p data-closure-ui={closureCopy.locale} className="ec-section-note">{state.message}</p>;
  }
  if (state.events.length === 0) {
    return (
      <p data-closure-ui={closureCopy.locale} className="ec-section-note">{closureCopy.text("No operator events recorded for this workflow yet.")}</p>
    );
  }
  return (
    <ul data-closure-ui={closureCopy.locale} className="ec-coord-list" data-cc-workflow-history={workflowId}>
      {state.events.map((e) => (
        <li key={e.id} className="ec-coord-row" data-cc-workflow-event={e.eventType}>
          <span className="ec-coord-type">{closureCopy.text(identifierLabel(e.eventType))}</span>
          <span className="ec-coord-explanation">{e.summary}</span>
          <time className="ec-chip-faint" dateTime={e.occurredAtUtc}>
            {formatUserDateTime(e.occurredAtUtc)}
          </time>
        </li>
      ))}
    </ul>
  );
}
