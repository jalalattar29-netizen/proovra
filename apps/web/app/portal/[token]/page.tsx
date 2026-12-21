"use client";
import {useCollaborationCopy as useExpansionCopy} from "../../../lib/collaboration-copy/use-collaboration-copy";

/**
 * PROOVRA Phase 2B — Portal dashboard.
 *
 * Renders the external reviewer's dashboard with:
 *   - reviewer identity + role + capabilities
 *   - scope + expiry
 *   - assigned reviews (pending / completed) with deep links
 *   - bounded limitations footer
 *
 * The raw token is taken from the route param and stored in memory
 * as the bearer for subsequent requests. If the bearer is missing
 * (e.g. user refreshed), we re-authenticate with the route token.
 */

import { use, useCallback, useEffect, useState } from "react";
import Link from "next/link";

import { identifierLabel, type ExternalPortalProjection } from "@proovra/shared";

import {
  authenticate,
  clearSessionId,
  fetchPortalDashboard,
  getSessionId,
  isPortalMfaDenial,
  logout as portalLogout,
  portalPathFor,
  readPortalFailure,
  resolvePortalBearer,
  type PortalMfaDetail,
} from "../../../lib/external-portal/portal-client";
import { formatUserDate, formatUserDateTime } from "../../../lib/date";
import { PortalMfaCodeStep } from "../../../components/external-portal/PortalMfaCodeStep";
import { PortalDenialNotice } from "../../../components/external-portal/PortalDenialNotice";

export default function PortalDashboardPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const expansionCopy = useExpansionCopy();
  const { token } = use(params);
  const [projection, setProjection] = useState<ExternalPortalProjection | null>(
    null,
  );
  const [denial, setDenial] = useState<string | null>(null);
  const [mfaStep, setMfaStep] = useState<{
    denial: string;
    detail: PortalMfaDetail | null;
  } | null>(null);

  const reauth = useCallback(async () => {
    // PRO-R1-04 — the path carries no credential: the bearer is this tab's.
    // A legacy /portal/<token> URL is taken in once and replaced in history.
    const { bearer, legacy } = resolvePortalBearer(token);
    if (legacy && typeof window !== "undefined") {
      window.history.replaceState(null, "", portalPathFor());
    }
    if (!bearer) {
      setDenial("TOKEN_INVALID");
      return false;
    }
    try {
      await authenticate({
        token: bearer,
        existingSessionId: getSessionId() ?? undefined,
      });
    } catch (err) {
      // D27 — a lapsed MFA satisfaction is answered with the code step.
      const failure = readPortalFailure(err);
      if (failure.denial && isPortalMfaDenial(failure.denial)) {
        setMfaStep({ denial: failure.denial, detail: failure.mfa });
      } else {
        setDenial(failure.denial ?? "TOKEN_INVALID");
      }
      return false;
    }
    return true;
  }, [token]);

  const load = useCallback(async () => {
    const ok = await reauth();
    if (!ok) return;
    try {
      const proj = await fetchPortalDashboard();
      setProjection(proj);
    } catch (err) {
      // D27 — a lapsed MFA satisfaction is answered with the code step.
      const failure = readPortalFailure(err);
      if (failure.denial && isPortalMfaDenial(failure.denial)) {
        setMfaStep({ denial: failure.denial, detail: failure.mfa });
      } else {
        setDenial(failure.denial ?? "TOKEN_INVALID");
      }
    }
  }, [reauth]);

  useEffect(() => {
    void load();
  }, [load]);

  // D58 — an ended session is answered by exchanging the invitation token
  // again WITHOUT the ended session id, which opens a fresh session (or, for
  // an MFA grant, emails a fresh code and lands on the code step).
  const signInAgain = useCallback(() => {
    clearSessionId();
    setDenial(null);
    setProjection(null);
    void load();
  }, [load]);
  const retry = useCallback(() => {
    setDenial(null);
    void load();
  }, [load]);

  if (mfaStep) {
    return (
      <main
        data-portal-mfa-gate
        style={{ maxWidth: 480, margin: "0 auto", padding: "40px 16px" }}
      >
        <h1 style={{ fontSize: 20, margin: 0 }}>{expansionCopy.text("Confirm it is you")}</h1>
        <PortalMfaCodeStep
          token={decodeURIComponent(token)}
          denial={mfaStep.denial}
          detail={mfaStep.detail}
          existingSessionId={getSessionId()}
          onVerified={() => {
            setMfaStep(null);
            void load();
          }}
        />
      </main>
    );
  }

  if (denial) {
    return (
      <main
        data-portal-denied
        style={{
          maxWidth: 480,
          margin: "0 auto",
          padding: 40,
          textAlign: "center",
        }}
      >
        {/* D58 — product copy; the code rides only as a data attribute. */}
        <PortalDenialNotice
          denial={denial}
          onReauthenticate={signInAgain}
          onRetry={retry}
        />
      </main>
    );
  }

  if (!projection) {
    return (
      <main style={{ padding: 40, textAlign: "center" }}>{expansionCopy.text("Loading portal…")}</main>
    );
  }

  return (
    <main
      data-portal-dashboard
      data-portal-role={projection.reviewer.role}
      style={{
        maxWidth: 980,
        margin: "0 auto",
        padding: "24px 18px",
        color: "#0f172a",
        fontFamily: "Inter, system-ui, sans-serif",
      }}
    >
      <PortalRibbon projection={projection} onLogout={async () => {
        await portalLogout();
        window.location.href = "/portal";
      }} />
      <AssignedList projection={projection} />
      <LimitationsFooter limitations={projection.limitations} />
    </main>
  );
}

function PortalRibbon({
  projection,
  onLogout,
}: {
  projection: ExternalPortalProjection;
  onLogout: () => void;
}) {
  const expansionCopy = useExpansionCopy();
  return (
    <header
      data-portal-ribbon
      style={{
        display: "flex",
        gap: 8,
        alignItems: "center",
        padding: "10px 14px",
        background: "#0f172a",
        color: "#fafafa",
        borderRadius: 10,
        fontSize: 12,
      }}
    >
      <strong style={{ fontSize: 13 }}>{expansionCopy.text("External Reviewer Portal")}</strong>
      <Pill label={expansionCopy.text(`Role: ${identifierLabel(projection.reviewer.role)}`)} />
      {projection.reviewer.organization ? (
        <Pill label={projection.reviewer.organization} />
      ) : null}
      <Pill label={expansionCopy.text(`Pending ${projection.pendingCount}`)} />
      <Pill label={expansionCopy.text(`Completed ${projection.completedCount}`)} />
      <Pill label={expansionCopy.text(`Scope: ${projection.scope.kind}`)} />
      {/* Phase 2B Closure — federation + adaptive auth chips. */}
      <Pill
        data-portal-auth-method-chip={projection.session.authMethod}
        label={expansionCopy.text(`Signed in with ${projection.session.authMethod === "SSO" ? "single sign-on" : "invitation link"}`)}
      />
      {projection.session.mfaRequired ? (
        <Pill
          data-portal-mfa-chip={
            projection.session.mfaSatisfied ? "SATISFIED" : "REQUIRED"
          }
          label={
            projection.session.mfaSatisfied ? expansionCopy.text("MFA satisfied") : expansionCopy.text("MFA required")
          }
        />
      ) : null}
      {projection.session.ssoConnectionId ? (
        <Pill
          data-portal-sso-chip
          label={expansionCopy.text(`SSO bound: ${projection.session.ssoConnectionId.slice(0, 8)}…`)}
        />
      ) : null}
      <span style={{ flex: 1 }} />
      <Pill
        label={expansionCopy.text(`Expires ${formatUserDateTime(projection.scope.expiresAtUtc)}`)}
      />
      <button
        type="button"
        data-portal-logout
        onClick={onLogout}
        style={{
          marginLeft: 8,
          background: "transparent",
          border: "1px solid rgba(255,255,255,0.24)",
          color: "#fafafa",
          fontSize: 11,
          padding: "3px 10px",
          borderRadius: 6,
          cursor: "pointer",
        }}
      >{expansionCopy.text("Log out")}</button>
    </header>
  );
}

function Pill({ label }: { label: string }) {
  return (
    <span
      data-portal-ribbon-pill
      style={{
        padding: "3px 8px",
        borderRadius: 999,
        background: "rgba(255,255,255,0.1)",
        border: "1px solid rgba(255,255,255,0.18)",
        fontSize: 11,
        fontWeight: 600,
        whiteSpace: "nowrap",
      }}
    >
      {label}
    </span>
  );
}

function AssignedList({
  projection,
}: {
  projection: ExternalPortalProjection;
}) {
  const expansionCopy = useExpansionCopy();
  return (
    <section
      data-portal-assigned
      style={{
        marginTop: 18,
        background: "#fff",
        border: "1px solid rgba(15, 23, 42, 0.08)",
        borderRadius: 12,
        padding: 12,
      }}
    >
      <h2 style={{ fontSize: 14, marginTop: 0 }}>{expansionCopy.text("Assigned reviews")}</h2>
      {projection.assigned.length === 0 ? (
        <p style={{ color: "#475569", fontSize: 12 }}>{expansionCopy.text("No reviews are currently assigned to your grant.")}</p>
      ) : (
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
          <thead>
            <tr style={{ textAlign: "left", color: "#475569" }}>
              <th style={th}>{expansionCopy.text("Workflow")}</th>
              <th style={th}>{expansionCopy.text("Status")}</th>
              <th style={th}>{expansionCopy.text("Due")}</th>
              <th style={th}>{expansionCopy.text("Open")}</th>
            </tr>
          </thead>
          <tbody>
            {projection.assigned.map((a) => (
              <tr key={a.workflowId} data-portal-assigned-row={a.workflowId}>
                <td style={td}>
                  <code>{a.workflowId.slice(0, 8)}{expansionCopy.text("…")}</code>
                </td>
                <td style={td}>
                  {a.submittedDecisionAtUtc ? (
                    <code
                      data-portal-row-status="DECIDED"
                      style={statusChip("#16a34a")}
                    >{expansionCopy.text("DECIDED")}</code>
                  ) : (
                    <code
                      data-portal-row-status="PENDING"
                      style={statusChip("#f59e0b")}
                    >{expansionCopy.text("PENDING")}</code>
                  )}
                </td>
                <td style={td}>
                  {a.dueAt ? formatUserDate(a.dueAt) : "—"}
                </td>
                <td style={td}>
                  <Link
                    href={portalPathFor(`/work/${a.workflowId}`)}
                    data-portal-open-review={a.workflowId}
                    style={{ color: "#0f172a", textDecoration: "underline" }}
                  >{expansionCopy.text("Open review →")}</Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** What the portal does not do, in a sentence: these reached the reviewer as raw constants. */
const LIMITATION_COPY: Record<string, string> = {
  PORTAL_NOT_A_LEGAL_OPINION: "A decision here is not a legal opinion.",
  PORTAL_NEVER_ASSERTS_AUTHENTICITY: "PROOVRA records what you decide. It does not assert that content is authentic.",
  PORTAL_ACCESS_ENDS_AT_GRANT_EXPIRY: "Your access ends when this invitation expires.",
  PORTAL_ACTIVITY_IS_AUDITED: "Your activity here is audited.",
};

function LimitationsFooter({ limitations }: { limitations: ReadonlyArray<string> }) {
  const expansionCopy = useExpansionCopy();
  return (
    <footer
      data-portal-limitations
      style={{
        marginTop: 18,
        padding: 10,
        background: "rgba(15, 23, 42, 0.04)",
        border: "1px dashed rgba(15, 23, 42, 0.18)",
        borderRadius: 8,
        fontSize: 11,
        color: "#475569",
      }}
    >
      <strong style={{ color: "#0f172a" }}>{expansionCopy.text("Portal limitations")}</strong>
      <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
        {limitations.map((l) => (
          <li key={l}>
            {LIMITATION_COPY[l] ?? expansionCopy.text(identifierLabel(l))}
          </li>
        ))}
      </ul>
    </footer>
  );
}

const th = { padding: "6px 8px", borderBottom: "1px solid #e2e8f0" } as const;
const td = { padding: "6px 8px", borderBottom: "1px solid #f1f5f9" } as const;

function statusChip(color: string) {
  return {
    padding: "1px 6px",
    borderRadius: 4,
    background: `${color}1f`,
    color,
    fontSize: 10,
    fontWeight: 700,
  } as const;
}
