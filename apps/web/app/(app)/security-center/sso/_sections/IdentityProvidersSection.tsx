"use client";
import { confirmationText } from "../../../../../lib/confirmation-copy";
import { filterOptionLabel } from "../../../../../lib/filter-option-copy";
import { useAssuranceCopy as useExpansionCopy } from "../../../../../lib/assurance-copy/use-assurance-copy";

/**
 * SSO CONNECTIONS — create, lifecycle, signing and domain policy.
 *
 * PV-DUP-001 — ONE SSO CONSOLE. This section was the whole of
 * `/admin/identity/providers`: the same endpoint (`/v1/admin/identity/providers`)
 * as `/security-center/sso`, behind a different gate, in a different navigation
 * family. Two places configured the same tenant SSO, and a change made in one
 * was invisible in the other's navigation. It now renders inside the canonical
 * SSO console, beside the SAML configuration it feeds, and the old URL
 * redirects there.
 *
 * Hard rules (unchanged from the providers console):
 *   - A client secret is shown ONCE on create (`clientSecretOnce`) and dropped
 *     from state after dismissal or a workspace switch.
 *   - Reads only ever carry the preview (`ck-***-abcd`) and key fingerprints —
 *     never a private key.
 *   - Creating, transitioning and changing signing policy route through step-up.
 *   - A 402/403/404 is a DENIAL, rendered as one — never as "nothing here".
 *
 * The page owns one refresh key: this section reloads when it changes and
 * reports its own changes through `onChanged`, so the SAML section below and
 * this one never show two different lists.
 */

import { AppListbox } from "../../../../../components/app-primitives/AppListbox";
import { toSafeUserError } from "../../../../../lib/feedback/toSafeUserError";
import React, { useCallback, useEffect, useRef, useState } from "react";

import { apiFetch } from "../../../../../lib/api";
import { ResultCount } from "../../../../../components/ui/ResultCount";
import { useTeamId, useTenantGuard } from "../../../../../lib/platform-context";
import {
  StepUpModal,
  useStepUpAction,
} from "../../../../../components/identity-security/StepUpModal";
import { useConfirmAction } from "../../../../../components/ui/ConfirmActionModal";
import { PageSection } from "../../../../../components/ui/PageShell";
import { Card } from "../../../../../components/ui/Card";
import { Button } from "../../../../../components/ui/Button";
import { EmptyState } from "../../../../../components/ui/EmptyState";
import { FederationReadinessSection } from "./FederationReadinessSection";
import { AdmInline } from "../../../../../components/admin/AdminSurfaces";
import { formatCellDateTime } from "../../../../../lib/date";
import { Badge } from "../../../../../components/ui/Badge";
import { statusTone } from "../../../../../components/ui/StatusBadge";
import { OrganizationIdentityScopeNote } from "../../../../../components/identity-security/OrganizationIdentityScopeNote";
import { ssoConnectionStatusLabel } from "../../../../../lib/labels/identityOrgLabels";

type SsoProvider =
  | "GENERIC_OIDC"
  | "GENERIC_SAML"
  | "GENERIC_SCIM"
  | "OKTA"
  | "AZURE_AD"
  | "GOOGLE_WORKSPACE";

type SsoConnection = {
  id: string;
  provider: SsoProvider;
  displayName: string;
  /**
   * SUSPENDED (members audit DOM-13) is written only by Organization
   * suspension and restored only by Organization resume; the one
   * administrator transition out of it is REVOKED.
   */
  status: "PENDING" | "ACTIVE" | "DISABLED" | "REVOKED" | "SUSPENDED";
  issuerUrl: string | null;
  clientId: string | null;
  clientSecretPreview: string | null;
  allowedEmailDomains: string[];
  jitDefaultRole: "MEMBER" | "VIEWER" | null;
  notes: string | null;
  createdByUserId: string;
  createdAt: string;
  updatedAt: string;
  lastUsedAtUtc: string | null;
  // Phase 3 — SAML SP signing + verified-domain policy STATUS. The private
  // key is NEVER present here — only status + fingerprint.
  samlSignRequests: boolean;
  restrictToVerifiedDomains: boolean;
  samlSpKeyConfigured: boolean;
  samlSpKeyFingerprint: string | null;
  samlSpEnvKeyAvailable: boolean;
  samlSpSigningKeySource: "stored" | "env" | "none";
  samlSpCertificateConfigured: boolean;
};

const SAML_PROVIDERS: SsoProvider[] = ["GENERIC_SAML"];

const PROVIDER_LABELS: Record<SsoProvider, string> = {
  GENERIC_OIDC: "Generic OIDC",
  GENERIC_SAML: "Generic SAML",
  GENERIC_SCIM: "Generic SCIM",
  OKTA: "Okta",
  AZURE_AD: "Microsoft Entra ID",
  GOOGLE_WORKSPACE: "Google Workspace",
};

const OIDC_PROVIDERS: SsoProvider[] = [
  "GENERIC_OIDC",
  "OKTA",
  "AZURE_AD",
  "GOOGLE_WORKSPACE",
];

const CREATE_FORM_ID = "sso-new-connection-form";

/**
 * SSO_CONNECTION_EXISTS — one live connection per provider per Organization
 * (members audit DOM-13). The shared map has no entry for it, and the 409
 * bucket ("review your input") would send the operator back to a form that
 * was never wrong, so this surface owns the sentence. Registered in
 * lib/feedback/error-code-registry.ts against this file.
 */
const SSO_CONNECTION_EXISTS_COPY =
  "Your organization already has a live connection for this provider. Disable or revoke that connection first — an organization signs in through one connection per provider.";

function actionErrorMessage(err: unknown, fallback: string): string {
  const code = (err as { code?: unknown })?.code;
  if (typeof code === "string" && code.toUpperCase() === "SSO_CONNECTION_EXISTS") {
    return SSO_CONNECTION_EXISTS_COPY;
  }
  // Everything else — ORGANIZATION_IDENTITY_ADMIN_REQUIRED included — reads
  // its registered copy through the one sanitizer.
  return toSafeUserError(err, { message: fallback }).message;
}

/** The badge tone of a lifecycle status — SUSPENDED is held, not failed. */
function connectionStatusTone(status: SsoConnection["status"]) {
  return status === "SUSPENDED" ? "pending" : statusTone(status);
}

type Denial = { kind: "forbidden" | "not_found" | "entitlement"; detail: string };

function readDenial(err: unknown): Denial | null {
  const e = (err ?? {}) as { status?: unknown; statusCode?: unknown; code?: unknown };
  const status = typeof e.statusCode === "number" ? e.statusCode : e.status;
  const code = typeof e.code === "string" ? e.code.toLowerCase() : "";
  // The Organization identity refusal answers a WRITE, not a read: its
  // registered copy (toSafeUserError) names who can act, so it is not
  // repainted as "you don't have access to identity providers".
  if (code === "organization_identity_admin_required") return null;
  if (status === 402 || code.includes("enterprise_feature_required")) {
    return {
      kind: "entitlement",
      detail:
        "Single sign-on is part of the Enterprise plan. This plan does not include it, so the server declined to return provider configuration.",
    };
  }
  if (status === 403 || code === "forbidden" || code === "permission_denied") {
    return {
      kind: "forbidden",
      detail:
        "Your role in this workspace does not allow managing identity providers. Nothing was loaded and nothing was changed.",
    };
  }
  if (status === 404 || code === "not_found") {
    return {
      kind: "not_found",
      detail:
        "Your organization's identity configuration is not available to your account. If you expected access, ask an organization owner or admin to grant it.",
    };
  }
  return null;
}

function DenialPanel({ denial }: { denial: Denial }) {
  const expansionCopy = useExpansionCopy();
  return (
    <Card
      variant="status"
      tone="risk"
      padding="comfortable"
      data-testid="providers-denied"
      data-denial-kind={denial.kind}
    >
      <strong style={{ fontSize: 14 }}>
        {expansionCopy.text(denial.kind === "entitlement"
          ? "Not included in this plan"
          : "You don't have access to identity providers")}
      </strong>
      <p className="adm-help" style={{ marginTop: 6, marginBottom: 0, maxWidth: 620 }}>
        {denial.detail}
      </p>
    </Card>
  );
}

export function IdentityProvidersSection({
  refreshKey,
  onChanged,
}: {
  /** Bumped by the page whenever any section changed a connection. */
  refreshKey: number;
  /** Report a change so every section on the page re-reads. */
  onChanged: () => void;
}) {
  const expansionCopy = useExpansionCopy();
  const teamId = useTeamId();
  const stepUp = useStepUpAction({ teamId });
  const { confirm } = useConfirmAction();
  const { stamp, isStale } = useTenantGuard();
  const [providers, setProviders] = useState<SsoConnection[] | null>(null);
  /** The server's list cap, reported alongside the connections. */
  const [providersCap, setProvidersCap] = useState<number | undefined>(undefined);
  const [verifiedDomainCount, setVerifiedDomainCount] = useState<number>(0);
  const [denial, setDenial] = useState<Denial | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [createForm, setCreateForm] = useState({
    provider: "GOOGLE_WORKSPACE" as SsoProvider,
    displayName: "",
    issuerUrl: "https://accounts.google.com/.well-known/openid-configuration",
    clientId: "",
    clientSecret: "",
    allowedEmailDomains: "",
    jitDefaultRole: "MEMBER" as "MEMBER" | "VIEWER" | "",
  });
  const [revealedSecret, setRevealedSecret] = useState<string | null>(null);
  /** The control that opened the form — focus returns here on cancel. */
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  /** The form's first field — focus moves here when the form opens. */
  const firstFieldRef = useRef<HTMLButtonElement | null>(null);

  // PHASE 12B — every await is bracketed by the tenant guard: a workspace
  // switch mid-flight drops the result instead of painting another
  // Organization's identity configuration into this one.
  const load = useCallback(async () => {
    if (!teamId) return;
    const captured = stamp();
    try {
      const r = (await apiFetch(
        `/v1/admin/identity/providers?teamId=${encodeURIComponent(teamId)}`,
        { method: "GET" },
      )) as {
        providers?: SsoConnection[];
        verifiedDomainCount?: number;
        providersCap?: number;
      };
      if (isStale(captured)) return;
      setProviders(r.providers ?? []);
      setProvidersCap(r.providersCap);
      setVerifiedDomainCount(r.verifiedDomainCount ?? 0);
      setDenial(null);
      setError(null);
    } catch (err) {
      if (isStale(captured)) return;
      const d = readDenial(err);
      if (d) {
        setDenial(d);
        setProviders([]);
        setError(null);
        return;
      }
      setDenial(null);
      setError(toSafeUserError(err, { message: "Could not load providers." }).message);
      setProviders([]);
    }
  }, [teamId, stamp, isStale]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  // A one-time secret must never survive a workspace switch.
  useEffect(() => {
    setRevealedSecret(null);
  }, [teamId]);

  // The opened form is announced by focus landing in it, not by appearing
  // somewhere below the fold with nothing to say it did.
  useEffect(() => {
    if (showCreate) firstFieldRef.current?.focus();
  }, [showCreate]);

  const openCreate = () => {
    setShowCreate(true);
    setRevealedSecret(null);
  };
  const cancelCreate = () => {
    setShowCreate(false);
    triggerRef.current?.focus();
  };

  const submitCreate = useCallback(async () => {
    if (!teamId) return;
    setBusy("create");
    setRevealedSecret(null);
    setError(null);
    const captured = stamp();
    try {
      const allowedEmailDomains = createForm.allowedEmailDomains
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      // Creating a connection installs a credential that can mint sessions for
      // every workspace of the Organization — it routes through step-up like every other
      // sensitive identity mutation.
      const res = (await stepUp.runStepUpAction(async (headers) =>
        apiFetch("/v1/admin/identity/providers", {
          method: "POST",
          headers: { "content-type": "application/json", ...(headers ?? {}) },
          body: JSON.stringify({
            teamId,
            provider: createForm.provider,
            displayName: createForm.displayName,
            issuerUrl: createForm.issuerUrl || undefined,
            clientId: createForm.clientId || undefined,
            clientSecret: createForm.clientSecret || undefined,
            allowedEmailDomains,
            jitDefaultRole: createForm.jitDefaultRole || undefined,
          }),
        }),
      )) as { clientSecretOnce?: unknown } | null;
      if (isStale(captured)) return;
      if (res && typeof res.clientSecretOnce === "string") {
        setRevealedSecret(res.clientSecretOnce);
      }
      setShowCreate(false);
      // Never keep the submitted secret in form state after the write.
      setCreateForm((p) => ({ ...p, clientSecret: "" }));
      onChanged();
    } catch (err) {
      if (isStale(captured)) return;
      const code = (err as { code?: string })?.code;
      if (code === "STEP_UP_CANCEL") {
        setError("Step-up cancelled — no connection was created.");
      } else {
        setError(actionErrorMessage(err, "Could not create connection."));
      }
    } finally {
      setBusy(null);
    }
  }, [teamId, createForm, onChanged, stepUp, stamp, isStale]);

  const transition = useCallback(
    async (id: string, nextStatus: string) => {
      if (!teamId) return;
      // Disabling or revoking a live connection locks every user who signs in
      // through it out of the workspace — confirm explicitly.
      if (nextStatus === "REVOKED" || nextStatus === "DISABLED") {
        const ok = await confirm({
          title:
            expansionCopy.text(nextStatus === "REVOKED"
              ? "Revoke this identity provider?"
              : "Disable this identity provider?"),
          description:
            expansionCopy.text(nextStatus === "REVOKED"
              ? "Revoking is permanent and applies to every workspace of your organization. Anyone who signs in through this provider will be unable to authenticate, and the connection cannot be re-activated — you would have to configure a new one."
              : "While disabled, nobody in any workspace of your organization can sign in through this provider. You can re-activate it later."),
          confirmLabel: nextStatus === "REVOKED" ? "Revoke provider" : "Disable provider",
          tone: "danger",
          testId: `provider-transition-${nextStatus.toLowerCase()}`,
        });
        if (!ok) return;
      }
      setBusy(id);
      setError(null);
      const captured = stamp();
      try {
        await stepUp.runStepUpAction(async (headers) =>
          apiFetch(`/v1/admin/identity/providers/${encodeURIComponent(id)}/transition`, {
            method: "POST",
            headers: { "content-type": "application/json", ...(headers ?? {}) },
            body: JSON.stringify({ teamId, nextStatus }),
          }),
        );
        if (isStale(captured)) return;
        onChanged();
      } catch (err) {
        if (isStale(captured)) return;
        const code = (err as { code?: string })?.code;
        if (code === "STEP_UP_CANCEL") {
          setError("Step-up cancelled — the provider was not changed.");
        } else {
          setError(actionErrorMessage(err, "Transition failed."));
        }
      } finally {
        setBusy(null);
      }
    },
    [teamId, onChanged, stepUp, confirm, stamp, isStale, expansionCopy],
  );

  const updatePolicy = useCallback(
    async (
      id: string,
      patch: {
        samlSignRequests?: boolean;
        restrictToVerifiedDomains?: boolean;
        samlSpPrivateKey?: string | null;
        samlSpCertificate?: string | null;
      },
    ) => {
      if (!teamId) return;
      setBusy(id);
      setError(null);
      const captured = stamp();
      try {
        // The private key (if any) is sent write-only; the response projection
        // NEVER returns it back — we only re-read status + fingerprint.
        await stepUp.runStepUpAction(async (headers) =>
          apiFetch(`/v1/admin/identity/providers/${encodeURIComponent(id)}/policy`, {
            method: "POST",
            headers: { "content-type": "application/json", ...(headers ?? {}) },
            body: JSON.stringify({ teamId, ...patch }),
          }),
        );
        if (isStale(captured)) return;
        onChanged();
      } catch (err) {
        if (isStale(captured)) return;
        const code = (err as { code?: string })?.code;
        if (code === "STEP_UP_CANCEL") {
          setError("Step-up cancelled — no changes were saved.");
        } else {
          setError(toSafeUserError(err, { message: "Could not update this connection." }).message);
        }
      } finally {
        setBusy(null);
      }
    },
    [teamId, stepUp, onChanged, stamp, isStale],
  );

  if (!teamId) return null;

  const isOidc = OIDC_PROVIDERS.includes(createForm.provider);

  return (
    <>
      <OrganizationIdentityScopeNote subject="Single sign-on connections, their signing and domain policy" />
      {expansionCopy.text(error ? <AdmInline state="error">{expansionCopy.text(error)}</AdmInline> : null)}
      {expansionCopy.text(revealedSecret ? (
        <Card variant="status" tone="verified" padding="compact">
          <strong>{expansionCopy.text("Client secret created.")}</strong>{expansionCopy.text(" Copy now — this is the only time it will be shown:")}{expansionCopy.text(" ")}
          <code style={{ fontFamily: "monospace" }}>{revealedSecret}</code>
          <Button
            variant="secondary"
            size="sm"
            style={{ marginInlineStart: 12 }}
            onClick={() => setRevealedSecret(null)}
          >{expansionCopy.text("Dismiss")}</Button>
        </Card>
      ) : null)}

      <PageSection
        title={expansionCopy.text("Readiness")}
        description={expansionCopy.text("Whether each connection can actually sign someone in, which organization domains are DNS-verified, and whether this organization requires directory-managed identity. Every check is computed server-side.")}
      >
        <FederationReadinessSection teamId={teamId} />
      </PageSection>

      <PageSection
        title={expansionCopy.text("Connections")}
        description={expansionCopy.text("Every identity provider of your organization, shared by all of its workspaces: create one, move it through its lifecycle, and set its signing and domain policy.")}
      >
        <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 8 }}>
          <Button
            ref={triggerRef}
            variant="enterprise"
            onClick={() => (showCreate ? cancelCreate() : openCreate())}
            aria-expanded={showCreate}
            aria-controls={CREATE_FORM_ID}
            data-testid="sso-new-connection"
          >{expansionCopy.text("New connection")}</Button>
        </div>

        {showCreate ? (
          <section
            id={CREATE_FORM_ID}
            aria-label={expansionCopy.text("New SSO connection")}
            style={{ marginBottom: 12 }}
          >
            <Card variant="admin" padding="comfortable" title={expansionCopy.text("New SSO connection")}>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 240px), 1fr))",
                  gap: 12,
                }}
              >
                <Field label={expansionCopy.text("Provider")}>
                  <AppListbox
                    value={createForm.provider}
                    options={[
                      ...(Object.keys(PROVIDER_LABELS) as SsoProvider[]).map((k) => ({ value: k, label: PROVIDER_LABELS[k] })),
                    ]}
                    onChange={(next) => setCreateForm((p) => ({ ...p, provider: next as SsoProvider }))}
                    triggerRef={firstFieldRef}
                  />
                </Field>
                <Field label={expansionCopy.text("Display name")}>
                  <input
                    className="adm-input"
                    value={createForm.displayName}
                    onChange={(e) => setCreateForm((p) => ({ ...p, displayName: e.target.value }))}
                    placeholder={expansionCopy.text("Acme Corp Okta")}
                  />
                </Field>
                {expansionCopy.text(isOidc ? (
                  <>
                    <Field label={expansionCopy.text("Issuer URL (OIDC discovery)")}>
                      <input
                        className="adm-input"
                        value={createForm.issuerUrl}
                        onChange={(e) => setCreateForm((p) => ({ ...p, issuerUrl: e.target.value }))}
                      />
                    </Field>
                    <Field label={expansionCopy.text("Client ID")}>
                      <input
                        className="adm-input"
                        value={createForm.clientId}
                        onChange={(e) => setCreateForm((p) => ({ ...p, clientId: e.target.value }))}
                      />
                    </Field>
                    <Field label={expansionCopy.text("Client secret")}>
                      <input
                        type="password"
                        className="adm-input"
                        value={createForm.clientSecret}
                        onChange={(e) =>
                          setCreateForm((p) => ({ ...p, clientSecret: e.target.value }))
                        }
                      />
                    </Field>
                  </>
                ) : null)}
                <Field label={expansionCopy.text("Allowed email domains (comma-separated)")}>
                  <input
                    className="adm-input"
                    value={createForm.allowedEmailDomains}
                    onChange={(e) =>
                      setCreateForm((p) => ({ ...p, allowedEmailDomains: e.target.value }))
                    }
                    placeholder={expansionCopy.text("acme.com, ops.acme.com")}
                  />
                </Field>
                <Field label={expansionCopy.text("JIT default role")}>
                  <AppListbox
                    value={createForm.jitDefaultRole}
                    options={[
                      { value: "", label: filterOptionLabel("JIT disabled", expansionCopy.locale) },
                      { value: "MEMBER", label: filterOptionLabel("Member", expansionCopy.locale) },
                      { value: "VIEWER", label: filterOptionLabel("Viewer", expansionCopy.locale) },
                    ]}
                    onChange={(next) => setCreateForm((p) => ({
                                            ...p,
                                            jitDefaultRole: next as "MEMBER" | "VIEWER" | "",
                                          }))}
                  />
                </Field>
              </div>
              <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
                <Button
                  variant="enterprise"
                  loading={busy === "create"}
                  disabled={busy === "create"}
                  onClick={submitCreate}
                >
                  {expansionCopy.text(busy === "create" ? "Creating…" : "Create connection")}
                </Button>
                <Button variant="ghost" onClick={cancelCreate}>{expansionCopy.text("Cancel")}</Button>
              </div>
            </Card>
          </section>
        ) : null}

        {expansionCopy.text(providers === null ? (
          <Card variant="summary" padding="comfortable" data-testid="providers-loading">
            <p className="adm-help">{expansionCopy.text("Loading identity providers…")}</p>
          </Card>
        ) : denial ? (
          <DenialPanel denial={denial} />
        ) : providers.length === 0 ? (
          <EmptyState
            variant="inline"
            framed
            title={expansionCopy.text("No SSO provider configured")}
            purpose="Connect an identity provider (Okta, Entra ID, Google Workspace, or generic OIDC/SAML) with New connection above to enable single sign-on and just-in-time provisioning across your organization's workspaces."
          />
        ) : (
          <div
            style={{
              width: "100%",
              overflowX: "auto",
              border: "1px solid var(--border-default)",
              borderRadius: "var(--radius-card)",
              background: "var(--surface-card)",
            }}
          >
            <table className="adm-table">
              <thead>
                <tr>
                  <th>{expansionCopy.text("Provider")}</th>
                  <th>{expansionCopy.text("Name")}</th>
                  <th>{expansionCopy.text("Status")}</th>
                  <th>{expansionCopy.text("JIT")}</th>
                  <th>{expansionCopy.text("Domains")}</th>
                  <th>{expansionCopy.text("Last used")}</th>
                  <th>{expansionCopy.text("Actions")}</th>
                </tr>
              </thead>
              <tbody>
                {expansionCopy.text(providers.map((p) => (
                  <React.Fragment key={p.id}>
                    <tr>
                      <td>
                        <span style={{ fontWeight: 600 }}>{expansionCopy.text(PROVIDER_LABELS[p.provider])}</span>
                      </td>
                      <td>
                        {p.displayName}
                        {expansionCopy.text(p.clientSecretPreview ? (
                          <div className="adm-help" style={{ fontFamily: "monospace", fontSize: 11 }}>{expansionCopy.text("secret ")}{p.clientSecretPreview}
                          </div>
                        ) : null)}
                      </td>
                      <td>
                        <span data-connection-status={p.status}>
                          <Badge tone={connectionStatusTone(p.status)}>
                            {expansionCopy.text(ssoConnectionStatusLabel(p.status))}
                          </Badge>
                        </span>
                        {expansionCopy.text(p.status === "SUSPENDED" ? (
                          <div className="adm-help" style={{ fontSize: 11, marginTop: 4, maxWidth: 220 }}>{expansionCopy.text("Paused while your organization is suspended. Resuming the organization restores it; here it can only be revoked.")}</div>
                        ) : null)}
                      </td>
                      <td>
                        <span className="adm-help">{expansionCopy.text(p.jitDefaultRole ?? "disabled")}</span>
                      </td>
                      <td>
                        {expansionCopy.text(p.allowedEmailDomains.length === 0 ? (
                          <span className="adm-help">{expansionCopy.text("any")}</span>
                        ) : (
                          <span className="adm-help" style={{ fontSize: 11 }}>
                            {expansionCopy.text(p.allowedEmailDomains.join(", "))}
                          </span>
                        ))}
                      </td>
                      <td>
                        <span className="adm-help">{expansionCopy.text(formatCellDateTime(p.lastUsedAtUtc))}</span>
                      </td>
                      <td>
                        <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                          <Button
                            variant="secondary"
                            size="sm"
                            aria-expanded={expanded === p.id}
                            onClick={() => setExpanded((cur) => (cur === p.id ? null : p.id))}
                          >
                            {expansionCopy.text(expanded === p.id ? "Hide policy" : "Signing & policy")}
                          </Button>
                          {expansionCopy.text(p.status === "PENDING" ? (
                            <Button
                              variant="secondary"
                              size="sm"
                              disabled={busy === p.id}
                              onClick={() => transition(p.id, "ACTIVE")}
                            >{expansionCopy.text("Activate")}</Button>
                          ) : null)}
                          {expansionCopy.text(p.status === "ACTIVE" ? (
                            <Button
                              variant="secondary"
                              size="sm"
                              disabled={busy === p.id}
                              onClick={() => transition(p.id, "DISABLED")}
                            >{expansionCopy.text("Disable")}</Button>
                          ) : null)}
                          {expansionCopy.text(p.status === "DISABLED" ? (
                            <Button
                              variant="secondary"
                              size="sm"
                              disabled={busy === p.id}
                              onClick={() => transition(p.id, "ACTIVE")}
                            >{expansionCopy.text("Re-activate")}</Button>
                          ) : null)}
                          {expansionCopy.text(p.status !== "REVOKED" ? (
                            <Button
                              variant="destructive"
                              size="sm"
                              disabled={busy === p.id}
                              onClick={() => transition(p.id, "REVOKED")}
                            >{expansionCopy.text("Revoke")}</Button>
                          ) : null)}
                        </div>
                      </td>
                    </tr>
                    {expansionCopy.text(expanded === p.id ? (
                      <tr>
                        <td style={{ padding: 0 }} colSpan={7}>
                          <PolicyPanel
                            connection={p}
                            verifiedDomainCount={verifiedDomainCount}
                            busy={busy === p.id}
                            onUpdate={(patch) => updatePolicy(p.id, patch)}
                          />
                        </td>
                      </tr>
                    ) : null)}
                  </React.Fragment>
                )))}
              </tbody>
            </table>
            {/* The connection list reads under a fixed server cap, which the
                route ships rather than keeping to itself. */}
            <ResultCount
              shown={providers.length}
              cap={providersCap}
              noun="connection"
              data-testid="admin-providers-count"
            />
          </div>
        ))}
      </PageSection>

      <StepUpModal control={stepUp} />
    </>
  );
}

function PolicyPanel({
  connection,
  verifiedDomainCount,
  busy,
  onUpdate,
}: {
  connection: SsoConnection;
  verifiedDomainCount: number;
  busy: boolean;
  onUpdate: (patch: {
    samlSignRequests?: boolean;
    restrictToVerifiedDomains?: boolean;
    samlSpPrivateKey?: string | null;
    samlSpCertificate?: string | null;
    clientSecret?: string;
  }) => void;
}) {
  const expansionCopy = useExpansionCopy();
  const isSaml = SAML_PROVIDERS.includes(connection.provider);
  const noVerifiedDomains = verifiedDomainCount === 0;
  // PRO-A2U-05 — removing the request-signing key is destructive: confirm first.
  const { confirm } = useConfirmAction();
  const [keyDraft, setKeyDraft] = useState("");
  const [certDraft, setCertDraft] = useState("");
  const [secretDraft, setSecretDraft] = useState("");
  const keyReasonId = `sso-key-reason-${connection.id}`;
  const domainReasonId = `sso-domain-reason-${connection.id}`;

  const signingSourceLabel =
    connection.samlSpSigningKeySource === "stored"
      ? "Stored (per-connection key)"
      : connection.samlSpSigningKeySource === "env"
        ? "Configured on the server"
        : "Not configured";
  const nothingToInstall = keyDraft.trim() === "" && certDraft.trim() === "";

  return (
    <div data-assurance-ui={expansionCopy.locale === "de" ? "de" : undefined}
      style={{
        background: "var(--surface-muted)",
        borderTop: `1px solid var(--border-default)`,
        padding: 16,
        display: "flex",
        flexDirection: "column",
        gap: 16,
      }}
    >
      {expansionCopy.text(isSaml ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <strong style={{ fontSize: 13 }}>{expansionCopy.text("SAML SP request signing")}</strong>
          <div className="adm-help" style={{ fontSize: 12 }}>{expansionCopy.text("Signing key source: ")}<strong>{signingSourceLabel}</strong>
            {expansionCopy.text(connection.samlSpKeyFingerprint ? (
              <>
                {expansionCopy.text(" · ")}{expansionCopy.text("fingerprint (SHA-256):")}{expansionCopy.text(" ")}
                <code style={{ fontFamily: "monospace", fontSize: 11 }}>
                  {expansionCopy.text(connection.samlSpKeyFingerprint.slice(0, 16))}{expansionCopy.text("…")}</code>
              </>
            ) : null)}
            {expansionCopy.text(" · ")}{expansionCopy.text("SP certificate: ")}{expansionCopy.text(connection.samlSpCertificateConfigured ? "configured" : "none")}
          </div>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
            <input
              type="checkbox"
              checked={connection.samlSignRequests}
              disabled={busy}
              onChange={(e) => onUpdate({ samlSignRequests: e.target.checked })}
            />
            <span>{expansionCopy.text("Sign AuthnRequests")}</span>
          </label>
          {expansionCopy.text(connection.samlSignRequests && connection.samlSpSigningKeySource === "none" ? (
            <div className="adm-help" style={{ fontSize: 12, color: "var(--warning-strong)" }}>{expansionCopy.text("Signing is enabled but no signing key is available. Add a per-connection key below — until then requests are sent unsigned.")}</div>
          ) : null)}

          <div className="adm-help" style={{ fontSize: 12, marginTop: 4 }}>{expansionCopy.text("Replace signing key (PEM, write-only — never shown again):")}</div>
          <textarea
            value={keyDraft}
            disabled={busy}
            onChange={(e) => setKeyDraft(e.target.value)}
            aria-label={expansionCopy.text("New SAML SP signing key (PEM)")}
            placeholder={expansionCopy.text("-----BEGIN PRIVATE KEY-----\n…\n-----END PRIVATE KEY-----")}
            className="adm-input"
            style={{ minHeight: 80, fontFamily: "monospace", fontSize: 11 }}
          />
          <textarea
            value={certDraft}
            disabled={busy}
            onChange={(e) => setCertDraft(e.target.value)}
            aria-label={expansionCopy.text("SAML SP certificate (base64), optional")}
            placeholder={expansionCopy.text("SP certificate (base64, no PEM header) — optional")}
            className="adm-input"
            style={{ minHeight: 60, fontFamily: "monospace", fontSize: 11 }}
          />
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <Button
              variant="enterprise"
              size="sm"
              loading={busy}
              disabled={busy || nothingToInstall}
              aria-describedby={nothingToInstall ? keyReasonId : undefined}
              onClick={() => {
                const patch: { samlSpPrivateKey?: string; samlSpCertificate?: string } = {};
                if (keyDraft.trim() !== "") patch.samlSpPrivateKey = keyDraft;
                if (certDraft.trim() !== "") patch.samlSpCertificate = certDraft;
                onUpdate(patch);
                setKeyDraft("");
                setCertDraft("");
              }}
            >
              {expansionCopy.text(busy ? "Saving…" : "Install / rotate key")}
            </Button>
            {expansionCopy.text(connection.samlSpKeyConfigured ? (
              <Button
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={() =>
                  void (async () => {
                    const ok = await confirm({
                      title: confirmationText("Clear the stored signing key?", expansionCopy.locale),
                      description: connection.samlSignRequests
                        ? "Request signing is on. Without a stored key, sign-in requests go out unsigned, and an identity provider that requires signed requests will refuse every sign-in until a key is installed again."
                        : "The per-connection request-signing key is removed. Install a key again before turning request signing on.",
                      confirmLabel: confirmationText("Clear key", expansionCopy.locale),
                      tone: "danger",
                      testId: `provider-clear-key-${connection.id}`,
                    });
                    if (ok) onUpdate({ samlSpPrivateKey: "" });
                  })()
                }
              >{expansionCopy.text("Clear stored key")}</Button>
            ) : null)}
            {expansionCopy.text(nothingToInstall ? (
              <span id={keyReasonId} className="adm-help" style={{ fontSize: 12 }}>{expansionCopy.text("Paste a signing key or a certificate to install.")}</span>
            ) : null)}
          </div>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div className="adm-help" style={{ fontSize: 12 }}>{expansionCopy.text("SP request signing applies to SAML connections only.")}</div>
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
            <strong>{expansionCopy.text("Replace client secret")}</strong>
            <span className="adm-help" style={{ fontSize: 12 }}>{expansionCopy.text("Sign-in needs the secret your identity provider issued. It is stored encrypted and never shown again.")}</span>
            <input
              type="password"
              autoComplete="off"
              value={secretDraft}
              disabled={busy}
              onChange={(e) => setSecretDraft(e.target.value)}
            />
          </label>
          <div>
            <Button
              variant="secondary"
              size="sm"
              disabled={busy || secretDraft.trim().length < 8}
              onClick={() => {
                onUpdate({ clientSecret: secretDraft.trim() });
                setSecretDraft("");
              }}
            >
              {expansionCopy.text(busy ? "Saving…" : "Save client secret")}
            </Button>
          </div>
        </div>
      ))}

      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <strong style={{ fontSize: 13 }}>{expansionCopy.text("Verified-domain restriction")}</strong>
        <div className="adm-help" style={{ fontSize: 12 }}>{expansionCopy.text("Verified organization domains: ")}<strong>{verifiedDomainCount}</strong>
        </div>
        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
          <input
            type="checkbox"
            checked={connection.restrictToVerifiedDomains}
            disabled={busy || (noVerifiedDomains && !connection.restrictToVerifiedDomains)}
            aria-describedby={
              noVerifiedDomains && !connection.restrictToVerifiedDomains ? domainReasonId : undefined
            }
            onChange={(e) => onUpdate({ restrictToVerifiedDomains: e.target.checked })}
          />
          <span>{expansionCopy.text("Restrict SSO logins to verified domains")}</span>
        </label>
        {expansionCopy.text(noVerifiedDomains && !connection.restrictToVerifiedDomains ? (
          <div
            id={domainReasonId}
            className="adm-help"
            style={{ fontSize: 12, color: "var(--warning-strong)" }}
          >{expansionCopy.text("Verify at least one organization domain before enabling this restriction.")}</div>
        ) : null)}
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  const expansionCopy = useExpansionCopy();
  return (
    <label data-assurance-ui={expansionCopy.locale === "de" ? "de" : undefined}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 4,
        fontSize: 12,
        color: "var(--ink-secondary)",
      }}
    >
      <span>{expansionCopy.text(label)}</span>
      {children}
    </label>
  );
}
