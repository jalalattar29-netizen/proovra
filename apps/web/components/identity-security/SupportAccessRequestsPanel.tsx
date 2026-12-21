"use client";
import {useClosureCopy} from "../../lib/closure-copy/use-closure-copy";

/**
 * OA-13 — THE CUSTOMER'S SIDE OF SUPPORT ACCESS.
 *
 * PROOVRA support can ask for time-limited support access to a customer. This
 * panel is where an owner or administrator of that customer — the account
 * holder, for a personal workspace — reads the request and answers it, in
 * their own session. Before it existed, the "customer approval" was a user id
 * typed by the support operator.
 *
 * It adds no authority. Every decision stays with the API:
 *   - `GET /v1/support-access/customer/requests` answers only with requests
 *     over organizations the caller is an owner or administrator of;
 *   - approve sends the terms that are on screen (organization, workspace,
 *     access level, duration), and the server approves only a request that
 *     still carries exactly those;
 *   - deny and revoke are refused for anyone else.
 *
 * Approving discloses record titles and owners' email addresses to staff, so —
 * like the organization's other security changes — the server asks the
 * approver to confirm who they are (a step-up bound to that one request). It
 * runs through the app's one step-up primitive (`runStepUpAction`), in the
 * workspace the list names (`stepUpTeamId`). The dialog is rendered once, as
 * a sibling of the card and inside no form, so confirming it submits nothing
 * else. Deny and revoke only ever end or prevent access and ask for nothing
 * more than the confirmation on screen.
 *
 * Mounted on the organization's Security tab (`organizationId` given) and on
 * the account's own Security pane (no id: everything the caller answers for).
 */

import { useCallback, useEffect, useRef, useState } from "react";

import { ProovraAlert } from "../feedback/ProovraAlert";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { StatusBadge } from "../ui/StatusBadge";
import { apiFetch } from "../../lib/api";
import { formatUserDateTime } from "../../lib/date";
import { toSafeUserError } from "../../lib/feedback/toSafeUserError";
import { useTeamId } from "../../lib/platform-context";
import { StepUpModal, isStepUpCancelled, useStepUpAction } from "./StepUpModal";
import {
  SUPPORT_GRANT_DOES_NOT_PERMIT,
  SUPPORT_GRANT_PERMITS,
  formatSupportDuration,
} from "../../lib/support-access/supportAccessCopy";

export type CustomerSupportAccessItem = {
  id: string;
  organizationId: string;
  organizationName: string;
  organizationKind: "ORGANIZATION" | "PERSONAL";
  workspace: { id: string; name: string } | null;
  accessLevel: string;
  reason: string;
  status: "PENDING" | "ACTIVE" | "DENIED" | "WITHDRAWN" | "REVOKED" | "EXPIRED";
  approvalBasis: string | null;
  emergencyReason: string | null;
  requestedAtUtc: string;
  requestedDurationSeconds: number | null;
  requestExpiresAtUtc: string | null;
  approvedAtUtc: string | null;
  approvedBy: string | null;
  expiresAtUtc: string | null;
  endedAtUtc: string | null;
  endedBySide: string | null;
  supportStaffRef: string;
  /** The workspace the approval's step-up is taken in; null when the approver has none. */
  stepUpTeamId?: string | null;
};

type ListResponse = {
  items?: CustomerSupportAccessItem[];
  organizations?: Array<{ id: string; name: string; kind: "ORGANIZATION" | "PERSONAL" }>;
};

type Outcome = { kind: "done" | "failed"; message: string };

/** What each refusal means for the person answering. */
const REFUSAL_COPY: Record<string, string> = {
  SUPPORT_REQUEST_TERMS_MISMATCH:
    "This request is not the one that was shown. It has been reloaded; read it again before you answer.",
  SUPPORT_REQUEST_NOT_PENDING:
    "This request was already answered or withdrawn. Nothing was changed.",
  SUPPORT_REQUEST_EXPIRED:
    "This request lapsed before it was answered. Nothing was approved; support can send a new one.",
  SUPPORT_GRANT_NOT_ACTIVE: "This access had already ended. Nothing was changed.",
  SUPPORT_APPROVER_IS_REQUESTER: "The person who asked for access cannot approve it.",
  STEP_UP_WORKSPACE_REQUIRED:
    "Approving needs an identity confirmation, which is made in a workspace. Join a workspace of this organization, then approve. You can deny the request without one.",
  rate_limited: "Too many answers in a short time. Wait a minute, then try again. Nothing was changed.",
  forbidden: "Only an owner or administrator can decide support access.",
  not_found: "This request is no longer available to you.",
};

function refusalMessage(err: unknown, fallback: string): string {
  const code = (err as { code?: string } | null)?.code;
  if (code && REFUSAL_COPY[code]) return REFUSAL_COPY[code];
  return toSafeUserError(err, { message: fallback }).message;
}

function scopeLabel(item: CustomerSupportAccessItem): string {
  if (item.organizationKind === "PERSONAL") {
    return item.workspace ? `your workspace ${item.workspace.name}` : "your account's workspace";
  }
  return item.workspace
    ? `the workspace ${item.workspace.name} of ${item.organizationName}`
    : `every workspace of ${item.organizationName}`;
}

function basisSentence(item: CustomerSupportAccessItem): string {
  if (item.approvalBasis === "CUSTOMER_APPROVED") {
    return `Approved${item.approvedBy ? ` by ${item.approvedBy}` : ""}${
      item.approvedAtUtc ? ` on ${formatUserDateTime(item.approvedAtUtc)}` : ""
    }.`;
  }
  if (item.approvalBasis === "EMERGENCY_NO_APPROVER") {
    return "Started by PROOVRA support without your approval, as an emergency.";
  }
  if (item.status === "PENDING" || item.status === "DENIED" || item.status === "WITHDRAWN") return "";
  if (item.status === "EXPIRED" && item.expiresAtUtc === null) return "";
  return "Started by PROOVRA support before customer approval was introduced.";
}

/**
 * The inline confirmation replaces the button that opened it, so the browser
 * would drop focus to the page body (found with the keyboard on the full
 * stack). The group takes focus when it appears: a screen reader announces the
 * question, and Tab goes to its two buttons.
 */
function ConfirmGroup({ label, kind, children }: { label: string; kind: "approve" | "deny" | "revoke"; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return (
    <div ref={ref} tabIndex={-1} role="group" aria-label={label} style={confirmStyle} data-support-confirm={kind}>
      {children}
    </div>
  );
}

export function SupportAccessRequestsPanel({ organizationId }: { organizationId?: string }) {
  const closureCopy = useClosureCopy();
  const [items, setItems] = useState<CustomerSupportAccessItem[] | null>(null);
  const [answerable, setAnswerable] = useState(0);
  const [loadFailed, setLoadFailed] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<{ id: string; action: "approve" | "deny" | "revoke" } | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  /**
   * Where focus goes once a confirmation closes: back to the button that
   * opened it (cancelled), or to the outcome message (answered). Applied after
   * the list has been re-read, when the row is where it will stay.
   */
  const sectionRef = useRef<HTMLElement | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ selector: string; n: number } | null>(null);
  const requestFocus = useCallback((selector: string) => setFocusRequest((f) => ({ selector, n: (f?.n ?? 0) + 1 })), []);
  useEffect(() => {
    if (!focusRequest) return;
    const root = sectionRef.current;
    const el = root?.querySelector<HTMLElement>(focusRequest.selector) ?? root?.querySelector<HTMLElement>("[data-support-access-heading]");
    el?.focus();
  }, [focusRequest]);
  const currentTeamId = useTeamId();
  const stepUp = useStepUpAction({ teamId: currentTeamId });

  const load = useCallback(async () => {
    try {
      const qs = organizationId ? `?organizationId=${encodeURIComponent(organizationId)}` : "";
      const res = (await apiFetch(`/v1/support-access/customer/requests${qs}`, { method: "GET" })) as ListResponse;
      setItems(Array.isArray(res?.items) ? res.items : []);
      setAnswerable(Array.isArray(res?.organizations) ? res.organizations.length : 0);
      setLoadFailed(null);
    } catch (err) {
      // This is where an approver is sent to answer; a failed read must say so
      // rather than look like "nothing was requested".
      setItems([]);
      setLoadFailed(toSafeUserError(err, { message: "Support access requests could not be loaded." }).message);
    }
  }, [organizationId]);

  useEffect(() => {
    void load();
  }, [load]);

  const act = useCallback(
    async (item: CustomerSupportAccessItem, action: "approve" | "deny" | "revoke") => {
      setBusyId(item.id);
      setOutcome(null);
      let focusAfter = "[data-support-access-outcome]";
      try {
        const send = (headers?: Record<string, string>) =>
          apiFetch(`/v1/support-access/customer/requests/${item.id}/${action}`, {
            method: "POST",
            headers: { "content-type": "application/json", ...(headers ?? {}) },
            body: JSON.stringify(
              action === "approve"
                ? {
                    // Exactly what is on screen. The server approves this, or nothing.
                    organizationId: item.organizationId,
                    teamId: item.workspace?.id ?? null,
                    accessLevel: item.accessLevel,
                    durationSeconds: item.requestedDurationSeconds,
                  }
                : {},
            ),
          });
        if (action === "approve") {
          // The server answers STEP_UP_REQUIRED; the primitive presents the
          // challenge and retries this one request with the verified id.
          await stepUp.runStepUpAction(send, {
            teamId: item.stepUpTeamId ?? null,
            title: "Approve PROOVRA support access",
          });
        } else {
          await send();
        }
        setOutcome({
          kind: "done",
          message:
            action === "approve"
              ? `Approved. Support access to ${scopeLabel(item)} is active for ${formatSupportDuration(item.requestedDurationSeconds ?? 0)} and ends by itself.`
              : action === "deny"
                ? "Denied. Nothing was disclosed."
                : "Revoked. The access has ended and nothing more is disclosed.",
        });
      } catch (err) {
        // Closing the identity confirmation is the approver's own decision:
        // nothing was approved and nothing failed.
        if (isStepUpCancelled(err)) {
          focusAfter = `[data-support-${action}="${item.id}"]`;
          return;
        }
        setOutcome({
          kind: "failed",
          message: refusalMessage(
            err,
            action === "approve"
              ? "The request could not be approved. Nothing was changed."
              : action === "deny"
                ? "The request could not be denied. Nothing was changed."
                : "The access could not be revoked. Try again; it also ends by itself at the time shown.",
          ),
        });
      } finally {
        setConfirming(null);
        setBusyId(null);
        await load();
        requestFocus(focusAfter);
      }
    },
    [load, stepUp, requestFocus],
  );

  if (items === null) return null;
  // Not someone who answers for this organization: say who does, on the
  // organization tab; stay out of the way on the account pane.
  if (!loadFailed && answerable === 0) {
    return organizationId ? (
      <section data-support-access-customer="not-approver" aria-label={closureCopy.text("PROOVRA support access")} style={sectionStyle}>
        <Card>
          <h3 style={headingStyle}>{closureCopy.text("PROOVRA support access")}</h3>
          <p style={{ margin: 0 }}>{closureCopy.text("Requests from PROOVRA support for access to this organization are decided by its owners and administrators.")}</p>
        </Card>
      </section>
    ) : null;
  }

  const pending = items.filter((i) => i.status === "PENDING");
  const active = items.filter((i) => i.status === "ACTIVE");
  const history = items.filter((i) => i.status !== "PENDING" && i.status !== "ACTIVE");

  return (
    <section data-closure-ui={closureCopy.locale} ref={sectionRef} data-support-access-customer="approver" aria-label={closureCopy.text("PROOVRA support access")} style={sectionStyle}>
      <Card>
        <h3 style={headingStyle} tabIndex={-1} data-support-access-heading>{closureCopy.text("PROOVRA support access")}</h3>
        <p style={{ marginTop: 0 }}>{closureCopy.text("PROOVRA support cannot see the names of your records unless you allow it. When they need to, they send a request here. You decide, and you can end access you approved at any time.")}</p>
        <details data-support-access-permits>
          <summary>{closureCopy.text("What approving allows")}</summary>
          <p style={{ margin: "8px 0 4px 0" }}>{closureCopy.text("While access is active, the one support staff member named in the request can:")}</p>
          <ul style={listStyle}>
            {SUPPORT_GRANT_PERMITS.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <p style={{ margin: "8px 0 4px 0" }}>{closureCopy.text("It never lets them:")}</p>
          <ul style={listStyle}>
            {SUPPORT_GRANT_DOES_NOT_PERMIT.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </details>

        {loadFailed ? (
          <div style={{ marginTop: 12 }} data-support-access-load-failed>
            <ProovraAlert severity="error" title={closureCopy.text("Support access could not be loaded")}>
              {loadFailed}{" "}
              <Button variant="secondary" size="sm" onClick={() => void load()}>{closureCopy.text("Try again")}</Button>
            </ProovraAlert>
          </div>
        ) : null}
        {outcome ? (
          <div style={{ marginTop: 12 }} role="status" tabIndex={-1} data-support-access-outcome={outcome.kind}>
            <ProovraAlert severity={outcome.kind === "done" ? "success" : "error"} title={outcome.kind === "done" ? closureCopy.text("Done") : closureCopy.text("Not changed")}>
              {outcome.message}
            </ProovraAlert>
          </div>
        ) : null}

        <h4 style={subheadingStyle}>{closureCopy.text("Waiting for your answer")}</h4>
        {pending.length === 0 ? (
          <p style={mutedStyle} data-support-access-none-pending>{closureCopy.text("No request is waiting. If PROOVRA support asks for access, it appears here.")}</p>
        ) : (
          <ul style={rowsStyle}>
            {pending.map((item) => {
              const duration = formatSupportDuration(item.requestedDurationSeconds ?? 0);
              const isConfirming = confirming?.id === item.id;
              return (
                <li data-closure-ui={closureCopy.locale} key={item.id} style={rowStyle} data-support-request={item.id} data-support-request-status="PENDING">
                  <div>
                    <strong>{closureCopy.text("Access to ")}{scopeLabel(item)}{closureCopy.text(" for ")}{duration}
                    </strong>
                    <div style={mutedStyle}>{closureCopy.text("Asked ")}{formatUserDateTime(item.requestedAtUtc)}{closureCopy.text(" by PROOVRA support staff (reference …")}{item.supportStaffRef}{closureCopy.text(").")}{item.requestExpiresAtUtc
                        ? closureCopy.text(` If nobody answers, the request lapses on ${formatUserDateTime(item.requestExpiresAtUtc)}.`)
                        : ""}
                    </div>
                    <div style={{ marginTop: 6 }}>
                      <span style={mutedStyle}>{closureCopy.text("Their reason: ")}</span>
                      {item.reason}
                    </div>
                  </div>
                  {isConfirming && confirming?.action === "approve" ? (
                    <ConfirmGroup label={closureCopy.text("Confirm approval")} kind="approve">
                      <p style={{ margin: 0 }}>{closureCopy.text("Approve support access to ")}{scopeLabel(item)}{closureCopy.text(" for ")}{duration}{closureCopy.text("? It starts now, ends by itself after ")}{duration}{closureCopy.text(", and you can revoke it sooner.")}</p>
                      <div style={actionsStyle}>
                        <Button size="sm" disabled={busyId !== null} onClick={() => void act(item, "approve")} data-support-approve-confirm={item.id}>{closureCopy.text("Approve for ")}{duration}
                        </Button>
                        <Button size="sm" variant="secondary" disabled={busyId !== null} onClick={() => { const back = confirming; setConfirming(null); if (back) requestFocus(`[data-support-${back.action}="${back.id}"]`); }}>{closureCopy.text("Cancel")}</Button>
                      </div>
                    </ConfirmGroup>
                  ) : isConfirming && confirming?.action === "deny" ? (
                    <ConfirmGroup label={closureCopy.text("Confirm denial")} kind="deny">
                      <p style={{ margin: 0 }}>{closureCopy.text("Deny this request? Nothing is disclosed. Support can send a new request later.")}</p>
                      <div style={actionsStyle}>
                        <Button size="sm" variant="destructive" disabled={busyId !== null} onClick={() => void act(item, "deny")} data-support-deny-confirm={item.id}>{closureCopy.text("Deny request")}</Button>
                        <Button size="sm" variant="secondary" disabled={busyId !== null} onClick={() => { const back = confirming; setConfirming(null); if (back) requestFocus(`[data-support-${back.action}="${back.id}"]`); }}>{closureCopy.text("Cancel")}</Button>
                      </div>
                    </ConfirmGroup>
                  ) : (
                    <div style={actionsStyle}>
                      <Button
                        size="sm"
                        disabled={busyId !== null || item.stepUpTeamId === null}
                        onClick={() => setConfirming({ id: item.id, action: "approve" })}
                        data-support-approve={item.id}
                      >{closureCopy.text("Approve")}</Button>
                      <Button size="sm" variant="secondary" disabled={busyId !== null} onClick={() => setConfirming({ id: item.id, action: "deny" })} data-support-deny={item.id}>{closureCopy.text("Deny")}</Button>
                    </div>
                  )}
                  {item.stepUpTeamId === null ? (
                    <p style={{ ...mutedStyle, margin: 0 }} data-support-approve-unavailable={item.id}>
                      {REFUSAL_COPY.STEP_UP_WORKSPACE_REQUIRED}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}

        <h4 style={subheadingStyle}>{closureCopy.text("Active now")}</h4>
        {active.length === 0 ? (
          <p style={mutedStyle} data-support-access-none-active>{closureCopy.text("PROOVRA support has no active access.")}</p>
        ) : (
          <ul style={rowsStyle}>
            {active.map((item) => {
              const isConfirming = confirming?.id === item.id && confirming.action === "revoke";
              return (
                <li data-closure-ui={closureCopy.locale} key={item.id} style={rowStyle} data-support-request={item.id} data-support-request-status="ACTIVE">
                  <div>
                    <strong>{closureCopy.text("Access to ")}{scopeLabel(item)}</strong>
                    <div style={mutedStyle}>
                      {item.expiresAtUtc ? closureCopy.text(`Ends ${formatUserDateTime(item.expiresAtUtc)}. `) : ""}
                      {basisSentence(item)}{closureCopy.text(" PROOVRA support staff reference …")}{item.supportStaffRef}{closureCopy.text(".")}</div>
                    {item.approvalBasis === "EMERGENCY_NO_APPROVER" ? (
                      <div style={{ marginTop: 6 }} data-support-emergency={item.id}>
                        <span style={mutedStyle}>{closureCopy.text("Why it was started without you: ")}</span>
                        {item.emergencyReason ?? closureCopy.text("No reason was recorded.")}
                      </div>
                    ) : null}
                    <div style={{ marginTop: 6 }}>
                      <span style={mutedStyle}>{closureCopy.text("Their reason: ")}</span>
                      {item.reason}
                    </div>
                  </div>
                  {isConfirming ? (
                    <ConfirmGroup label={closureCopy.text("Confirm revocation")} kind="revoke">
                      <p style={{ margin: 0 }}>{closureCopy.text("End this access now? Support stops seeing record names on their next request.")}</p>
                      <div style={actionsStyle}>
                        <Button size="sm" variant="destructive" disabled={busyId !== null} onClick={() => void act(item, "revoke")} data-support-revoke-confirm={item.id}>{closureCopy.text("Revoke access")}</Button>
                        <Button size="sm" variant="secondary" disabled={busyId !== null} onClick={() => { const back = confirming; setConfirming(null); if (back) requestFocus(`[data-support-${back.action}="${back.id}"]`); }}>{closureCopy.text("Cancel")}</Button>
                      </div>
                    </ConfirmGroup>
                  ) : (
                    <div style={actionsStyle}>
                      <Button size="sm" variant="destructive" disabled={busyId !== null} onClick={() => setConfirming({ id: item.id, action: "revoke" })} data-support-revoke={item.id}>{closureCopy.text("Revoke")}</Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {history.length > 0 ? (
          <details style={{ marginTop: 16 }} data-support-access-history>
            <summary>{closureCopy.text("Earlier requests and access (")}{history.length}{closureCopy.text(")")}</summary>
            <ul style={rowsStyle}>
              {history.map((item) => (
                <li key={item.id} style={rowStyle} data-support-request={item.id} data-support-request-status={item.status}>
                  <div>
                    <StatusBadge status={item.status} />{" "}
                    <span>{closureCopy.text("Access to ")}{scopeLabel(item)}</span>
                    <div style={mutedStyle}>{closureCopy.text("Asked ")}{formatUserDateTime(item.requestedAtUtc)}{closureCopy.text(". ")}{basisSentence(item)}
                      {item.status === "REVOKED"
                        ? closureCopy.text(` Revoked${item.endedBySide === "CUSTOMER" ? " by your organization" : item.endedBySide === "OPERATOR" ? " by PROOVRA support" : ""}${item.endedAtUtc ? ` on ${formatUserDateTime(item.endedAtUtc)}` : ""}.`)
                        : ""}
                      {item.status === "EXPIRED" && item.expiresAtUtc ? closureCopy.text(` Ended ${formatUserDateTime(item.expiresAtUtc)}.`) : ""}
                      {item.status === "EXPIRED" && !item.expiresAtUtc ? closureCopy.text(" Lapsed without an answer; nothing was disclosed.") : ""}
                      {item.status === "DENIED" ? closureCopy.text(" Denied; nothing was disclosed.") : ""}
                      {item.status === "WITHDRAWN" ? closureCopy.text(" Withdrawn by PROOVRA support before an answer; nothing was disclosed.") : ""}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </Card>
      {/* A sibling of the card, inside no form (OA-01): confirming the
          challenge retries the one approval and submits nothing else. */}
      <StepUpModal control={stepUp} />
    </section>
  );
}

const sectionStyle: React.CSSProperties = { display: "grid", gap: 12, marginBottom: 16 };
const headingStyle: React.CSSProperties = { margin: "0 0 8px 0", fontSize: 16 };
const subheadingStyle: React.CSSProperties = { margin: "16px 0 8px 0", fontSize: 14 };
const mutedStyle: React.CSSProperties = { fontSize: 12, color: "var(--ink-muted)" };
const listStyle: React.CSSProperties = { margin: "0 0 0 18px", padding: 0, listStyleType: "disc" };
const rowsStyle: React.CSSProperties = { listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 12 };
const rowStyle: React.CSSProperties = {
  display: "grid",
  gap: 10,
  padding: 12,
  border: "1px solid var(--rule)",
  borderRadius: 8,
  overflowWrap: "anywhere",
};
const confirmStyle: React.CSSProperties = { display: "grid", gap: 8 };
const actionsStyle: React.CSSProperties = { display: "flex", gap: 8, flexWrap: "wrap" };
