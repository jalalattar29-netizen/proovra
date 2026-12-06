"use client";

/**
 * PRA-A-11 — "SIGN-INS & SESSIONS" FOR ONE ACCOUNT.
 *
 * The platform owner could see a single "Last login" and nothing else, so
 * "did this customer sign in today, and how?" needed database access. This
 * panel lists the account's session-inventory rows from
 * `GET /v1/admin/users/:id/sign-ins` (platform admin, recently verified second
 * factor, every read audited), newest first, with cursor paging.
 *
 * WORDING IS PART OF THE CONTRACT
 *   - A row is a SIGN-IN only when the person proved who they are. Extension
 *     sessions (derived from a web session) and adopted legacy sessions are
 *     shown, labelled, and never called sign-ins.
 *   - "Recorded session state" is Active / Revoked / Expired as stored. It is
 *     never "online"; the last request a session made is "last request seen".
 *   - Account creation is its own line, not a sign-in.
 *   - Times read in the viewer's time zone with the zone named; UTC on hover.
 */

import * as React from "react";

import { Badge, type BadgeTone } from "../../../../../components/ui/Badge";
import { Button } from "../../../../../components/ui/Button";
import { EmptyState } from "../../../../../components/ui/EmptyState";
import { AdmReadFailure } from "../../../../../components/admin/AdminSurfaces";
import { apiFetch } from "../../../../../lib/api";
import { formatUserDateTime, formatUtcAuditDateTime } from "../../../../../lib/date";
import { toSafeUserError } from "../../../../../lib/feedback/toSafeUserError";
import { classifyAdminReadFailure, type AdminReadFailure } from "../../../../../lib/admin/read-state";

type SessionRow = {
  id: string;
  kind: "INTERACTIVE_SIGN_IN" | "EXTENSION_DERIVED" | "ADOPTED_LEGACY" | "OTHER";
  issuedAtUtc: string;
  expiresAtUtc: string;
  authMethod: string | null;
  viaSsoConnection: boolean;
  extensionDerived: boolean;
  state: "ACTIVE" | "REVOKED" | "EXPIRED";
  revokedAtUtc: string | null;
  revokedReason: string | null;
  quarantined: boolean;
  quarantinedAtUtc: string | null;
  quarantineReason: string | null;
  lastRequestSeenAtUtc: string | null;
  countryCode: string | null;
  client: { browser: string | null; os: string | null };
  ipPreview: string | null;
};

type SignInsPage = {
  account: { id: string; createdAtUtc: string; population: "registered" | "guest" | "closed" };
  view: "all" | "interactive";
  items: SessionRow[];
  nextCursor: string | null;
  hasMore: boolean;
  definitions?: Partial<Record<"signIn" | "recordedState" | "lastRequestSeen" | "notAccounts" | "clientChannel" | "coverage", string>>;
};

const PAGE_SIZE = 25;

const KIND_LABEL: Record<SessionRow["kind"], string> = {
  INTERACTIVE_SIGN_IN: "Sign-in",
  EXTENSION_DERIVED: "Browser-extension session (not a sign-in)",
  ADOPTED_LEGACY: "Adopted legacy session (not a sign-in)",
  OTHER: "Other session (not a sign-in)",
};

const METHOD_LABEL: Record<string, string> = {
  PASSWORD: "Password",
  MAGIC_LINK: "Email verification link",
  SOCIAL_OAUTH: "Google or Apple",
  SAML: "SAML single sign-on",
  OIDC: "OIDC single sign-on",
  ADOPTED_LEGACY: "Legacy token",
};

const STATE: Record<SessionRow["state"], { label: string; tone: BadgeTone }> = {
  ACTIVE: { label: "Active", tone: "verified" },
  REVOKED: { label: "Revoked", tone: "neutral" },
  EXPIRED: { label: "Expired", tone: "neutral" },
};

/** Viewer zone named in the text; UTC on hover and for assistive tech. */
function When({ iso }: { iso: string | null }) {
  if (!iso) return <span style={{ color: "var(--ink-muted)" }}>Not recorded</span>;
  return (
    <time dateTime={iso} title={formatUtcAuditDateTime(iso)}>
      {formatUserDateTime(iso)}
    </time>
  );
}

function methodLabel(r: SessionRow): string {
  if (r.extensionDerived) return "Derived from a signed-in web session";
  if (!r.authMethod) return "Not recorded (before 28 Oct 2026)";
  return METHOD_LABEL[r.authMethod] ?? r.authMethod;
}

function clientLabel(r: SessionRow): string {
  const parts = [r.client.browser, r.client.os].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : "Not recorded";
}

const cell: React.CSSProperties = { padding: "8px 10px", verticalAlign: "top", fontSize: 13, borderTop: "1px solid var(--border-default)" };
const head: React.CSSProperties = {
  padding: "6px 10px",
  textAlign: "left",
  fontSize: 11,
  fontWeight: 700,
  letterSpacing: "0.06em",
  textTransform: "uppercase",
  color: "var(--ink-muted)",
};

export function SignInsSessions({ userId }: { userId: string }) {
  const [view, setView] = React.useState<"all" | "interactive">("all");
  const [page, setPage] = React.useState<SignInsPage | null>(null);
  const [rows, setRows] = React.useState<SessionRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [failure, setFailure] = React.useState<AdminReadFailure | null>(null);

  const url = React.useCallback(
    (cursor: string | null) => {
      const qs = new URLSearchParams({ view, limit: String(PAGE_SIZE) });
      if (cursor) qs.set("cursor", cursor);
      return `/v1/admin/users/${encodeURIComponent(userId)}/sign-ins?${qs.toString()}`;
    },
    [userId, view],
  );

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const data = (await apiFetch(url(null))) as SignInsPage;
      setPage(data);
      setRows(Array.isArray(data?.items) ? data.items : []);
      setFailure(null);
    } catch (err) {
      setPage(null);
      setRows([]);
      setFailure(
        classifyAdminReadFailure(
          err,
          "This account's sign-ins could not be read. This is a not-connected state, not a statement that there were none.",
          toSafeUserError,
        ),
      );
    } finally {
      setLoading(false);
    }
  }, [url]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const loadMore = async () => {
    if (!page?.nextCursor) return;
    setLoadingMore(true);
    try {
      const data = (await apiFetch(url(page.nextCursor))) as SignInsPage;
      setPage(data);
      setRows((prev) => [...prev, ...(Array.isArray(data?.items) ? data.items : [])]);
    } catch (err) {
      setFailure(
        classifyAdminReadFailure(err, "Older sessions could not be read.", toSafeUserError),
      );
    } finally {
      setLoadingMore(false);
    }
  };

  const defs = page?.definitions ?? {};

  return (
    <div data-testid="admin-person-sign-ins">
      <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", marginBottom: 12 }}>
        <div role="group" aria-label="Which sessions" style={{ display: "inline-flex", gap: 6 }}>
          <Button
            variant={view === "all" ? "primary" : "secondary"}
            size="sm"
            aria-pressed={view === "all"}
            onClick={() => setView("all")}
            data-testid="admin-sign-ins-view-all"
          >
            All sessions
          </Button>
          <Button
            variant={view === "interactive" ? "primary" : "secondary"}
            size="sm"
            aria-pressed={view === "interactive"}
            onClick={() => setView("interactive")}
            data-testid="admin-sign-ins-view-interactive"
          >
            Sign-ins only
          </Button>
        </div>
        {page ? (
          <span style={{ fontSize: 13, color: "var(--ink-secondary)" }} data-testid="admin-sign-ins-account-created">
            Account created <When iso={page.account.createdAtUtc} /> (account creation, not a sign-in)
            {page.account.population === "guest" ? " · guest identity, not an account" : ""}
            {page.account.population === "closed" ? " · closed account" : ""}
          </span>
        ) : null}
      </div>

      {loading ? (
        <div style={{ fontSize: 13, color: "var(--ink-muted)" }}>Loading sign-ins…</div>
      ) : failure && rows.length === 0 ? (
        <AdmReadFailure failure={failure} onRetry={() => void load()} />
      ) : rows.length === 0 ? (
        <EmptyState
          variant="inline"
          title={view === "interactive" ? "No sign-ins recorded" : "No sessions recorded"}
          purpose={
            defs.coverage ??
            "Nothing is recorded in the session inventory for this account. Sign-ins from before the inventory existed are not listed."
          }
        />
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }} aria-label="Sign-ins and sessions">
            <thead>
              <tr>
                <th style={head}>Issued</th>
                <th style={head}>What</th>
                <th style={head}>Method</th>
                <th style={head}>Recorded state</th>
                <th style={head}>Last request seen</th>
                <th style={head}>Client · place</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} data-testid="admin-sign-in-row" data-kind={r.kind}>
                  <td style={cell}>
                    <When iso={r.issuedAtUtc} />
                  </td>
                  <td style={cell}>
                    <Badge tone={r.kind === "INTERACTIVE_SIGN_IN" ? "info" : "neutral"} subtle>
                      {KIND_LABEL[r.kind]}
                    </Badge>
                  </td>
                  <td style={cell}>
                    {methodLabel(r)}
                    {r.viaSsoConnection ? (
                      <div style={{ fontSize: 12, color: "var(--ink-muted)" }}>Through an identity provider connection</div>
                    ) : null}
                  </td>
                  <td style={cell}>
                    <Badge tone={STATE[r.state].tone} subtle>
                      {STATE[r.state].label}
                    </Badge>
                    <div style={{ fontSize: 12, color: "var(--ink-muted)", marginTop: 2 }}>
                      {r.state === "REVOKED" ? (
                        <>
                          Revoked <When iso={r.revokedAtUtc} />
                          {r.revokedReason ? ` · ${r.revokedReason}` : ""}
                        </>
                      ) : (
                        <>
                          {r.state === "EXPIRED" ? "Expired" : "Expires"} <When iso={r.expiresAtUtc} />
                        </>
                      )}
                    </div>
                    {r.quarantined ? (
                      <div style={{ marginTop: 4 }}>
                        <Badge tone="pending" subtle>
                          Quarantined{r.quarantineReason ? ` · ${r.quarantineReason}` : ""}
                        </Badge>
                      </div>
                    ) : null}
                  </td>
                  <td style={cell}>
                    <When iso={r.lastRequestSeenAtUtc} />
                  </td>
                  <td style={cell}>
                    {clientLabel(r)}
                    <div style={{ fontSize: 12, color: "var(--ink-muted)" }}>
                      {[r.countryCode, r.ipPreview].filter(Boolean).join(" · ") || "Place not recorded"}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {rows.length > 0 ? (
        <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 10, fontSize: 13, color: "var(--ink-secondary)" }}>
          <span data-testid="admin-sign-ins-count">
            {rows.length} {rows.length === 1 ? "row" : "rows"} shown{page?.hasMore ? "; older rows exist" : " (every recorded row in this view)"}
          </span>
          {page?.hasMore ? (
            <Button variant="secondary" size="sm" onClick={() => void loadMore()} loading={loadingMore} data-testid="admin-sign-ins-load-more">
              Load older sessions
            </Button>
          ) : null}
        </div>
      ) : null}

      <ul style={{ margin: "14px 0 0", paddingLeft: 18, fontSize: 12, color: "var(--ink-muted)", display: "grid", gap: 3 }} data-testid="admin-sign-ins-definitions">
        {[defs.signIn, defs.recordedState, defs.lastRequestSeen, defs.clientChannel, defs.notAccounts]
          .filter((d): d is string => typeof d === "string" && d.length > 0)
          .map((d) => (
            <li key={d}>{d}</li>
          ))}
      </ul>
    </div>
  );
}
