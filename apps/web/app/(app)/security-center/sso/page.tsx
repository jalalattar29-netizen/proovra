"use client";
import {useClosureCopy} from "../../../../lib/closure-copy/use-closure-copy";
import { useAssuranceCopy as useExpansionCopy } from "../../../../lib/assurance-copy/use-assurance-copy";

/**
 * Phase R8.2 / R8.2.1 / R8.2.2 — SAML SSO Connection Management.
 *
 * Admin surface for managing SAML 2.0 SP connections:
 *   - List configured SSO providers and their SAML status
 *   - Show SP metadata URL and explicit ACS URL (for IdP registration)
 *   - Ingest IdP metadata XML to configure SAML endpoints
 *   - Surface health warnings when consecutive auth failures are detected
 *   - Link to SP-initiated login test flow
 *   - R8.2.1: Test-connection preflight check with recorded PASSED/FAILED status
 *   - R8.2.1: Certificate rotation — add next cert, promote when IdP rotates
 *   - R8.2.1: Show cert fingerprints for both primary and next cert
 *   - R8.2.2: Show IdP Entity ID, NameID format, cert expiry date
 *   - R8.2.2: SCIM-managed JIT suppression warning
 *   - R8.2.2: Honest request signing status label
 *   - R8.2.2: Cert expiry warning banner (30/60/90-day thresholds)
 *
 * Hard rules:
 *   - Reads from /v1/admin/identity/providers?teamId=... (PHASE 12 — the /sso/ path segment never existed server-side; this page 404ed)
 *   - Ingests via POST /v1/auth/saml/:connectionId/ingest-metadata
 *   - Test-connection via POST /v1/auth/saml/:connectionId/test-connection
 *   - Cert rotation via PUT/DELETE /v1/auth/saml/:connectionId/certificate-next
 *   - Never stores or logs raw SAML assertions client-side
 *   - Shows only GENERIC_SAML connections in the SAML config panel
 *   - No raw certificate contents displayed — fingerprints only
 *   - ACS URL is derived from window.location, not hard-coded
 */

import { toSafeUserError } from "../../../../lib/feedback/toSafeUserError";
import { useEffect, useState } from "react";

import { apiBaseUrl, apiFetch } from "../../../../lib/api";
import { samlAcsUrl, samlLoginUrl, samlSpMetadataUrl } from "../../../../lib/identity/ssoSignIn";
import { formatUserDate, formatUtcAuditDateTime } from "../../../../lib/date";
import { useConfirmAction } from "../../../../components/ui/ConfirmActionModal";
// Phase P1.4 — step-up gating on certificate rotation. Cert
// promotion replaces the active IdP cert; mistakes lock users out
// of SSO. The backend's `enforceStepUpIfFlagged` returns 401
// STEP_UP_REQUIRED when the workspace flag is set; the hook
// surfaces the modal + retries once.
import {
  StepUpModal,
  useStepUpAction,
} from "../../../../components/identity-security/StepUpModal";
import { useTeamId } from "../../../../lib/platform-context";
import { PageRouteGate } from "../../../../components/navigation/PageRouteGate";
// Phase 2.3 — adopt AccessGate for the workspace-required + permission
// states. Previously these rendered bare grey text with no next step.
import { AccessGate } from "../../../../components/access/AccessGate";
import { PageShell, PageHeader, PageSection } from "../../../../components/ui/PageShell";
import { AdminVisualSystem } from "../../../../components/admin/AdminVisualSystem";
import { IdentityProvidersSection } from "./_sections/IdentityProvidersSection";
import { Card } from "../../../../components/ui/Card";
import { Button } from "../../../../components/ui/Button";
import { Badge } from "../../../../components/ui/Badge";
import { statusTone } from "../../../../components/ui/StatusBadge";
import { ssoConnectionStatusLabel } from "../../../../lib/labels/identityOrgLabels";
import { EmptyState } from "../../../../components/ui/EmptyState";

type SsoProvider = {
  id: string;
  provider: string;
  status: "PENDING" | "ACTIVE" | "DISABLED" | "REVOKED" | "SUSPENDED";
  samlSsoUrl?: string | null;
  samlCertFingerprint?: string | null;
  samlCertNextFingerprint?: string | null;
  samlEntityId?: string | null;
  consecutiveFailureCount?: number;
  outageDetectedAtUtc?: string | null;
  lastUsedAtUtc?: string | null;
  // R8.2.1 — test-connection fields
  samlLastTestedAt?: string | null;
  samlLastTestStatus?: "PASSED" | "FAILED" | null;
  samlLastTestError?: string | null;
  // R8.2.2 — compliance completeness fields
  samlIdpEntityId?: string | null;
  samlCertNotAfter?: string | null;
  samlNameIdFormat?: string | null;
  samlScimManaged?: boolean;
  jitDefaultRole?: string | null;
  // PRO-A2U-07 — request-signing facts (same projection the provider section reads).
  samlSignRequests?: boolean;
  samlSpSigningKeySource?: "stored" | "env" | "none";
};

type TestConnectionResult = {
  ok: boolean;
  status: "PASSED" | "FAILED";
  checks: Array<{ name: string; ok: boolean; detail?: string }>;
  errorCode: string | null;
  certFingerprint: string | null;
  certNextFingerprint: string | null;
};

type IngestResult = {
  ok: boolean;
  extracted: {
    ssoUrl: string;
    certFingerprint: string;
    nameIdFormat: string | null;
    entityId: string;
    // R8.2.2 — cert expiry parsed from the IdP cert X.509 NotAfter
    certNotAfter: string | null;
  };
};

/**
 * PV-DUP-001 — THE ONE SSO CONSOLE.
 *
 * `/admin/identity/providers` and this page both configured the same tenant
 * SSO through the same endpoint, under two gates and in two navigation
 * families. The providers console's connection lifecycle now renders here as
 * the Connections section, above the SAML configuration it feeds; the old URL
 * redirects. The gate is this page's OWN registry entry (`security_center.sso`,
 * organization workspaces) rather than the Security Center landing's — the
 * landing admits personal workspaces, SSO does not.
 */
export default function SsoAdminPage() {
  return (
    <PageRouteGate routeId="security_center.sso">
      <AdminVisualSystem>
        <SsoAdminContent />
      </AdminVisualSystem>
    </PageRouteGate>
  );
}

function SsoAdminContent() {
  const closureCopy = useClosureCopy();
  const expansionCopy = useExpansionCopy();
  const teamId = useTeamId();
  // P1.4 — step-up control wraps SAML certificate rotation. A 401
  // STEP_UP_REQUIRED surfaces the modal + retries with the
  // challenge header. Cert promotion replaces the live IdP cert
  // and is the most dangerous SAML mutation; this is the right
  // gate.
  const stepUp = useStepUpAction({ teamId });
  const [providers, setProviders] = useState<SsoProvider[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [metadataXml, setMetadataXml] = useState<Record<string, string>>({});
  const [ingestResult, setIngestResult] = useState<Record<string, IngestResult | null>>({});
  const [ingestError, setIngestError] = useState<Record<string, string | null>>({});
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [copied, setCopied] = useState<Record<string, boolean>>({});
  // R8.2.1 — test-connection state
  const [testResult, setTestResult] = useState<Record<string, TestConnectionResult | null>>({});
  const [testError, setTestError] = useState<Record<string, string | null>>({});
  const [testBusy, setTestBusy] = useState<Record<string, boolean>>({});
  // R8.2.1 — cert rotation state
  const [nextCertPem, setNextCertPem] = useState<Record<string, string>>({});
  const [certBusy, setCertBusy] = useState<Record<string, boolean>>({});
  const [certResult, setCertResult] = useState<Record<string, string | null>>({});
  const [certError, setCertError] = useState<Record<string, string | null>>({});
  const { confirm } = useConfirmAction();
  /**
   * ONE REFRESH KEY FOR THE PAGE. The Connections section and the SAML
   * section read the same list; either one changing a connection bumps this
   * and both re-read, so they never show two different lists.
   */
  const [version, setVersion] = useState(0);
  const bump = () => setVersion((v) => v + 1);

  useEffect(() => {
    if (!teamId) return;
    let cancelled = false;
    apiFetch(`/v1/admin/identity/providers?teamId=${encodeURIComponent(teamId)}`, {
      method: "GET",
    })
      .then((res: { providers: SsoProvider[] }) => {
        if (cancelled) return;
        setProviders(res.providers ?? []);
        setLoadError(null);
      })
      .catch((err: { message?: string }) => {
        if (cancelled) return;
        setLoadError(toSafeUserError(err, { message: "Could not load SSO providers." }).message);
      });
    return () => {
      cancelled = true;
    };
  }, [teamId, version]);

  // IDENT-004 — these go into an IdP, and the API host is what answers them.
  const apiBase = apiBaseUrl();
  const spMetadataUrl = (connectionId: string) => samlSpMetadataUrl(apiBase, connectionId);
  // R8.2.2 — ACS URL is the HTTP-POST binding endpoint the IdP POSTs assertions to.
  // Shown explicitly so operators can copy it into their IdP's SP configuration.
  const acsUrl = () => samlAcsUrl(apiBase);
  const loginTestUrl = (connectionId: string) => samlLoginUrl(apiBase, connectionId);

  // R8.2.2 — Human-readable cert expiry status label for the admin UI.
  function certExpiryLabel(certNotAfter: string | null | undefined): {
    label: string;
    style: "ok" | "warn" | "error";
  } {
    if (!certNotAfter) return { label: "Expiry unknown (ingest metadata to populate)", style: "warn" };
    const ms = new Date(certNotAfter).getTime() - Date.now();
    if (ms <= 0) return { label: `Expired ${formatUserDate(certNotAfter)}`, style: "error" };
    const days = Math.floor(ms / 86400000);
    if (days <= 30) return { label: `Expires in ${days} day${days !== 1 ? "s" : ""} — rotate immediately`, style: "error" };
    if (days <= 60) return { label: `Expires in ${days} days — rotation recommended`, style: "warn" };
    if (days <= 90) return { label: `Expires in ${days} days — plan rotation`, style: "warn" };
    return { label: `Expires ${formatUserDate(certNotAfter)}`, style: "ok" };
  }

  // R8.2.1 — Test-connection handler
  async function handleTestConnection(connectionId: string) {
    setTestBusy((prev) => ({ ...prev, [connectionId]: true }));
    setTestResult((prev) => ({ ...prev, [connectionId]: null }));
    setTestError((prev) => ({ ...prev, [connectionId]: null }));
    try {
      const result: TestConnectionResult = await apiFetch(
        `/v1/auth/saml/${encodeURIComponent(connectionId)}/test-connection`,
        { method: "POST" },
      );
      setTestResult((prev) => ({ ...prev, [connectionId]: result }));
      bump();
      // Refresh provider list so samlLastTestedAt / samlLastTestStatus are current
      if (teamId) {
        apiFetch(`/v1/admin/identity/providers?teamId=${encodeURIComponent(teamId)}`, {
          method: "GET",
        })
          .then((res: { providers: SsoProvider[] }) => {
            setProviders(res.providers ?? []);
          })
          .catch(() => null);
      }
    } catch (err) {
      setTestError((prev) => ({
        ...prev,
        [connectionId]: toSafeUserError(err, { message: "Test-connection failed." }).message,
      }));
    } finally {
      setTestBusy((prev) => ({ ...prev, [connectionId]: false }));
    }
  }

  // R8.2.1 — Add next certificate (rotation phase 1)
  async function handleAddNextCert(connectionId: string) {
    const rawPem = nextCertPem[connectionId] ?? "";
    if (!rawPem.trim()) return;
    // Strip PEM headers if present — API expects base64-only
    const base64 = rawPem
      .replace(/-----BEGIN CERTIFICATE-----/g, "")
      .replace(/-----END CERTIFICATE-----/g, "")
      .replace(/\s+/g, "");
    if (base64.length < 100) {
      setCertError((prev) => ({ ...prev, [connectionId]: "Certificate is too short. Paste the full PEM or base64 certificate." }));
      return;
    }
    setCertBusy((prev) => ({ ...prev, [connectionId]: true }));
    setCertResult((prev) => ({ ...prev, [connectionId]: null }));
    setCertError((prev) => ({ ...prev, [connectionId]: null }));
    try {
      // D10 — adding a rotation certificate changes which IdP signatures are
      // accepted, so the backend demands step-up exactly as for promotion.
      const result = (await stepUp.runStepUpAction(async (headers) =>
        apiFetch(
          `/v1/auth/saml/${encodeURIComponent(connectionId)}/certificate-next`,
          {
            method: "PUT",
            headers: { "content-type": "application/json", ...(headers ?? {}) },
            body: JSON.stringify({ certificate: base64 }),
          },
        ),
      )) as { ok: boolean; certNextFingerprint: string };
      setCertResult((prev) => ({
        ...prev,
        [connectionId]: `Next cert added. Fingerprint: ${result.certNextFingerprint}`,
      }));
      setNextCertPem((prev) => ({ ...prev, [connectionId]: "" }));
      bump();
    } catch (err) {
      setCertError((prev) => ({
        ...prev,
        [connectionId]: toSafeUserError(err, { message: "Failed to add next certificate." }).message,
      }));
    } finally {
      setCertBusy((prev) => ({ ...prev, [connectionId]: false }));
    }
  }

  // R8.2.1 — Promote next cert to primary (rotation phase 3)
  async function handlePromoteNextCert(connectionId: string) {
    const ok = await confirm({
      title: expansionCopy.text("Promote the rotation certificate to primary?"),
      description:
        expansionCopy.text("The current primary cert will be replaced. Only do this after confirming the IdP has switched to the new certificate. Mistakes lock users out of SSO."),
      confirmLabel: expansionCopy.text("Promote certificate"),
      tone: "danger",
      requireConfirmText: "PROMOTE",
      testId: "sso-cert-promote",
    });
    if (!ok) return;
    setCertBusy((prev) => ({ ...prev, [connectionId]: true }));
    setCertResult((prev) => ({ ...prev, [connectionId]: null }));
    setCertError((prev) => ({ ...prev, [connectionId]: null }));
    try {
      // P1.4 — step-up wraps the promotion. Cert promotion replaces
      // the active IdP cert on a live connection; if the workspace
      // step-up flag is set the backend returns 401 STEP_UP_REQUIRED
      // and the modal collects the re-auth before the operation
      // proceeds.
      const result = (await stepUp.runStepUpAction(async (headers) =>
        apiFetch(
          `/v1/auth/saml/${encodeURIComponent(connectionId)}/certificate-next`,
          { method: "DELETE", headers: { ...(headers ?? {}) } },
        ),
      )) as { ok: boolean; certFingerprint: string };
      setCertResult((prev) => ({
        ...prev,
        [connectionId]: `Certificate promoted. New primary fingerprint: ${result.certFingerprint}`,
      }));
      // Refresh to show updated fingerprints
      if (teamId) {
        apiFetch(`/v1/admin/identity/providers?teamId=${encodeURIComponent(teamId)}`, {
          method: "GET",
        })
          .then((res: { providers: SsoProvider[] }) => setProviders(res.providers ?? []))
          .catch(() => null);
      }
    } catch (err) {
      const code = (err as { code?: string })?.code;
      setCertError((prev) => ({
        ...prev,
        [connectionId]:
          code === "STEP_UP_CANCEL"
            ? "Step-up cancelled — certificate was not promoted."
            : toSafeUserError(err, { message: "Failed to promote certificate." }).message,
      }));
    } finally {
      setCertBusy((prev) => ({ ...prev, [connectionId]: false }));
    }
  }

  async function handleIngest(connectionId: string) {
    const xml = metadataXml[connectionId] ?? "";
    if (!xml.trim()) return;
    setBusy((prev) => ({ ...prev, [connectionId]: true }));
    setIngestResult((prev) => ({ ...prev, [connectionId]: null }));
    setIngestError((prev) => ({ ...prev, [connectionId]: null }));
    try {
      // PRO-017 — metadata replaces the primary IdP certificate, the same
      // trust change as a certificate rotation, so it is stepped up the same way.
      const result = (await stepUp.runStepUpAction(async (headers) =>
        apiFetch(
          `/v1/auth/saml/${encodeURIComponent(connectionId)}/ingest-metadata`,
          {
            method: "POST",
            headers: { "content-type": "application/json", ...(headers ?? {}) },
            body: JSON.stringify({ metadataXml: xml }),
          },
        ),
      )) as IngestResult;
      setIngestResult((prev) => ({ ...prev, [connectionId]: result }));
      bump();
    } catch (err) {
      setIngestError((prev) => ({
        ...prev,
        [connectionId]: toSafeUserError(err, { message: "Metadata ingest failed." }).message,
      }));
    } finally {
      setBusy((prev) => ({ ...prev, [connectionId]: false }));
    }
  }

  async function handleCopy(connectionId: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied((prev) => ({ ...prev, [connectionId]: true }));
      setTimeout(() => setCopied((prev) => ({ ...prev, [connectionId]: false })), 2000);
    } catch {
      // clipboard not available — noop
    }
  }

  const isSaml = (p: SsoProvider) => p.provider === "GENERIC_SAML";
  const isConfigured = (p: SsoProvider) =>
    Boolean(p.samlCertFingerprint && p.samlSsoUrl);

  return (
    <PageShell
      header={
        expansionCopy.text(<PageHeader
          eyebrow={expansionCopy.text("Security Center · SSO")}
          title={expansionCopy.text("Single sign-on")}
          subtitle={closureCopy.text("Identity providers of your organization, shared by every one of its workspaces: create and manage connections, then configure SAML — register the SP metadata URL with your IdP, ingest its metadata, test the connection and rotate certificates.")}
          contextStrip={
            /* Phase P1.1 — links to the new SSO Health + Visual Mapping pages.
               These are sibling routes; this main page stays the canonical
               place to ingest metadata / rotate certs. */
            <nav
              aria-label={expansionCopy.text("SSO operations")}
              style={{ display: "flex", gap: 12, fontSize: 13 }}
            >
              <a
                href="/security-center/sso/health"
                style={{ color: "#1e40af", textDecoration: "underline" }}
              >{expansionCopy.text("SSO Health dashboard →")}</a>
              <a
                href="/security-center/sso/mapping"
                style={{ color: "#1e40af", textDecoration: "underline" }}
              >{expansionCopy.text("Visual attribute mapping →")}</a>
            </nav>
          }
        />)
      }
    >
      {expansionCopy.text(loadError ? (
        <Card variant="status" tone="risk">
          {loadError}
        </Card>
      ) : null)}

      {expansionCopy.text(!teamId ? (
        <AccessGate
          kind="WORKSPACE_REQUIRED"
          surface="SSO"
          headline="Switch to a workspace to manage SSO"
          reason="SSO connections belong to your organization. Open any workspace of the organization to configure or test them."
          actions={[
            { label: closureCopy.text("Open workspaces"), href: "/workspaces", variant: "primary" },
            { label: closureCopy.text("Review plans"), href: "/billing", variant: "secondary" },
          ]}
          testid="sso-access-gate-no-workspace"
        />
      ) : (
        <IdentityProvidersSection refreshKey={version} onChanged={bump} />
      ))}

      {!teamId ? null : (
      <PageSection
        title={expansionCopy.text("SAML configuration")}
        description={expansionCopy.text("For each SAML connection: the SP metadata and ACS URLs to register with your IdP, the IdP metadata to ingest, a health check, and zero-downtime certificate rotation.")}
      >
      {providers === null && !loadError ? (
        <p style={mutedStyle}>{expansionCopy.text("Loading SSO providers…")}</p>
      ) : providers && providers.length === 0 ? (
        <EmptyState
          framed
          title={expansionCopy.text("No connection yet")}
          purpose="Create a connection under Connections above. A SAML connection then appears here for metadata ingest, testing and certificate rotation."
        />
      ) : (
        providers?.map((p) => (
          <Card key={p.id} variant="admin">
            <div style={providerHeaderStyle}>
              <div>
                <h2 style={sectionTitleStyle}>
                  {expansionCopy.text(p.provider.replace("_", " "))}
                  <span style={chipStyle}>{expansionCopy.text(p.id.slice(0, 8))}{expansionCopy.text("…")}</span>
                </h2>
                <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
                  <span data-connection-status={p.status}>
                    <Badge tone={p.status === "SUSPENDED" ? "pending" : statusTone(p.status)}>
                      {expansionCopy.text(ssoConnectionStatusLabel(p.status))}
                    </Badge>
                  </span>
                  {expansionCopy.text(isSaml(p) ? (
                    <Badge tone={isConfigured(p) ? "verified" : "pending"}>
                      {expansionCopy.text(isConfigured(p) ? "SAML configured" : "SAML not configured")}
                    </Badge>
                  ) : null)}
                </div>
              </div>
              {expansionCopy.text(p.lastUsedAtUtc ? (
                <div style={mutedStyle}>{expansionCopy.text("Last used: ")}{expansionCopy.text(formatUtcAuditDateTime(p.lastUsedAtUtc))}
                </div>
              ) : null)}
            </div>

            {/* Health warning */}
            {expansionCopy.text(p.outageDetectedAtUtc ? (
              <div style={warnBoxStyle}>
                <strong>{expansionCopy.text("Auth outage detected")}</strong>{expansionCopy.text(" — consecutive failures recorded since ")}{expansionCopy.text(formatUtcAuditDateTime(p.outageDetectedAtUtc))}{expansionCopy.text(".")}{expansionCopy.text(p.consecutiveFailureCount
                  ? ` ${p.consecutiveFailureCount} consecutive failure(s).`
                  : null)}{expansionCopy.text(" ")}{expansionCopy.text("Re-ingest IdP metadata or verify IdP availability.")}</div>
            ) : null)}

            {isSaml(p) ? (
              <>
                {/* SP Metadata URL + ACS URL */}
                <div style={fieldGroupStyle}>
                  <label style={labelStyle} htmlFor={`sso-sp-metadata-${p.id}`}>{expansionCopy.text("SP Metadata URL")}</label>
                  <p style={{ ...mutedStyle, marginBottom: 6 }}>{expansionCopy.text("Register this URL with your Identity Provider to configure the SAML trust. The endpoint serves the SP EntityDescriptor XML.")}</p>
                  <div style={copyRowStyle}>
                    <input
                      id={`sso-sp-metadata-${p.id}`}
                      readOnly
                      value={spMetadataUrl(p.id)}
                      style={readonlyInputStyle}
                      onFocus={(e) => e.target.select()}
                    />
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void handleCopy(p.id, spMetadataUrl(p.id))}
                    >
                      {expansionCopy.text(copied[p.id] ? "Copied" : "Copy")}
                    </Button>
                  </div>

                  {/* R8.2.2 — ACS URL shown explicitly so operators can configure it in IdP
                      without relying solely on metadata upload */}
                  <div style={{ marginTop: 10 }}>
                    <label style={labelStyle} htmlFor={`sso-acs-${p.id}`}>{expansionCopy.text("ACS URL (HTTP-POST Binding)")}</label>
                    <p style={{ ...mutedStyle, marginBottom: 4 }}>{expansionCopy.text("The endpoint your IdP will POST SAML assertions to. Use this if your IdP requires the ACS URL entered manually.")}</p>
                    <div style={copyRowStyle}>
                      <input
                        id={`sso-acs-${p.id}`}
                        readOnly
                        value={acsUrl()}
                        style={readonlyInputStyle}
                        onFocus={(e) => e.target.select()}
                      />
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => void handleCopy(`${p.id}_acs`, acsUrl())}
                      >
                        {expansionCopy.text(copied[`${p.id}_acs`] ? "Copied" : "Copy")}
                      </Button>
                    </div>
                  </div>

                  {/* PRO-A2U-07 — request signing as it is configured: signed only when
                      signing is on AND a key resolves (stored or environment), as the
                      SAML login path signs. Never claim signed if it is not. */}
                  <p style={{ ...mutedStyle, marginTop: 8 }} data-request-signing>
                    {expansionCopy.text(p.samlSignRequests === true &&
                    (p.samlSpSigningKeySource === "stored" || p.samlSpSigningKeySource === "env")
                      ? "Request signing: AuthnRequests are signed with the connection's signing key."
                      : p.samlSignRequests === true
                        ? "Request signing is on, but no signing key is installed: AuthnRequests go out unsigned until one is."
                        : "Request signing: off — AuthnRequests are sent unsigned.")}{expansionCopy.text(" ")}{expansionCopy.text("Assertions must be signed by the IdP.")}</p>
                </div>

                {/* R8.2.2 — SCIM-managed warning */}
                {p.samlScimManaged ? (
                  <div style={{ ...warnBoxStyle, marginTop: 12 }}>
                    <strong>{expansionCopy.text("SCIM-managed org:")}</strong>{expansionCopy.text(" Just-In-Time (JIT) user provisioning is suppressed for this connection because the organisation is managed by SCIM. Users must be provisioned by the SCIM directory sync, not by SAML login. Logins from unknown users will be rejected.")}</div>
                ) : null}

                {/* Existing SAML config summary — R8.2.2 extended */}
                {expansionCopy.text(isConfigured(p) ? (
                  <div style={fieldGroupStyle}>
                    <label style={labelStyle}>{expansionCopy.text("Current SAML Configuration")}</label>

                    {/* R8.2.2 — cert expiry warning banner */}
                    {expansionCopy.text((() => {
                      const expiry = certExpiryLabel(p.samlCertNotAfter);
                      if (expiry.style !== "ok") {
                        return (
                          <div data-closure-ui={closureCopy.locale} style={expiry.style === "error" ? { ...warnBoxStyle, borderColor: "#fecaca", background: "#fef2f2", color: "#7f1d1d" } : warnBoxStyle}>
                            <strong>{expansionCopy.text("Certificate expiry warning:")}</strong> {expiry.label}{expansionCopy.text(".")}{expansionCopy.text(" ")}{expansionCopy.text("Use the certificate rotation panel below to add and promote a new IdP signing certificate before expiry.")}</div>
                        );
                      }
                      return null;
                    })())}

                    <div style={configSummaryStyle}>
                      <div>
                        <span style={mutedStyle}>{expansionCopy.text("SSO URL: ")}</span>
                        <code style={codeStyle}>{p.samlSsoUrl}</code>
                      </div>
                      {/* R8.2.2 — SP Entity ID (what the SP sends in AuthnRequests) */}
                      {expansionCopy.text(p.samlEntityId ? (
                        <div>
                          <span style={mutedStyle}>{expansionCopy.text("SP Entity ID: ")}</span>
                          <code style={codeStyle}>{p.samlEntityId}</code>
                        </div>
                      ) : null)}
                      {/* R8.2.2 — IdP Entity ID (from the IdP's metadata EntityDescriptor) */}
                      {expansionCopy.text(p.samlIdpEntityId ? (
                        <div>
                          <span style={mutedStyle}>{expansionCopy.text("IdP Entity ID: ")}</span>
                          <code style={codeStyle}>{p.samlIdpEntityId}</code>
                        </div>
                      ) : null)}
                      {/* R8.2.2 — NameID format */}
                      {expansionCopy.text(p.samlNameIdFormat ? (
                        <div>
                          <span style={mutedStyle}>{expansionCopy.text("NameID format: ")}</span>
                          <code style={codeStyle}>{p.samlNameIdFormat}</code>
                        </div>
                      ) : null)}
                      <div>
                        <span style={mutedStyle}>{expansionCopy.text("Cert fingerprint (SHA-256): ")}</span>
                        <code style={codeStyle}>{p.samlCertFingerprint}</code>
                      </div>
                      {/* R8.2.2 — Cert expiry date */}
                      {expansionCopy.text(p.samlCertNotAfter ? (
                        <div>
                          <span style={mutedStyle}>{expansionCopy.text("Cert expiry: ")}</span>
                          <code style={{
                            ...codeStyle,
                            color: certExpiryLabel(p.samlCertNotAfter).style === "error"
                              ? "#7f1d1d"
                              : certExpiryLabel(p.samlCertNotAfter).style === "warn"
                                ? "#92400e"
                                : undefined,
                          }}>
                            {certExpiryLabel(p.samlCertNotAfter).label}
                          </code>
                        </div>
                      ) : (
                        <div>
                          <span style={mutedStyle}>{expansionCopy.text("Cert expiry: ")}</span>
                          <code style={{ ...codeStyle, color: "#92400e" }}>{expansionCopy.text("Unknown — re-ingest metadata to populate")}</code>
                        </div>
                      ))}
                      {/* R8.2.2 — JIT provisioning status */}
                      <div>
                        <span style={mutedStyle}>{expansionCopy.text("JIT provisioning: ")}</span>
                        <code style={codeStyle}>
                          {expansionCopy.text(p.samlScimManaged
                            ? "disabled (SCIM-managed)"
                            : p.jitDefaultRole
                              ? `enabled (role: ${p.jitDefaultRole})`
                              : "disabled")}
                        </code>
                      </div>
                    </div>
                  </div>
                ) : null)}

                {/* R8.2.1 — Test-connection preflight */}
                {expansionCopy.text(isConfigured(p) ? (
                  <div style={fieldGroupStyle}>
                    <label style={labelStyle}>{expansionCopy.text("Connection Health Check")}</label>
                    <p style={{ ...mutedStyle, marginBottom: 8 }}>{expansionCopy.text("Verify that your SAML configuration is complete and internally consistent. This check is performed locally — no browser redirect to your IdP occurs and no session is created.")}</p>

                    {/* Last test status from DB */}
                    {expansionCopy.text(p.samlLastTestedAt ? (
                      <div style={lastTestBannerStyle(p.samlLastTestStatus ?? null)}>{expansionCopy.text("Last tested: ")}{expansionCopy.text(formatUtcAuditDateTime(p.samlLastTestedAt))}
                        {expansionCopy.text(" — ")}
                        <strong>{expansionCopy.text(p.samlLastTestStatus ?? "unknown")}</strong>
                        {expansionCopy.text(p.samlLastTestError ? (
                          <span style={{ marginLeft: 8, fontFamily: "monospace", fontSize: 11 }}>{expansionCopy.text("(")}{p.samlLastTestError}{expansionCopy.text(")")}</span>
                        ) : null)}
                      </div>
                    ) : null)}

                    <Button
                      variant="primary"
                      size="sm"
                      style={{ marginTop: 8 }}
                      loading={testBusy[p.id]}
                      disabled={testBusy[p.id]}
                      onClick={() => void handleTestConnection(p.id)}
                    >
                      {expansionCopy.text(testBusy[p.id] ? "Running check…" : "Run health check")}
                    </Button>

                    {expansionCopy.text(testError[p.id] ? (
                      <div style={{ ...errorBoxStyle, marginTop: 10 }}>{expansionCopy.text(testError[p.id])}</div>
                    ) : null)}

                    {expansionCopy.text(testResult[p.id] ? (
                      <div style={{
                        ...(testResult[p.id]!.ok ? successBoxStyle : errorBoxStyle),
                        marginTop: 10,
                      }}>
                        <strong>
                          {expansionCopy.text(testResult[p.id]!.ok ? "✓ All checks passed" : "✗ Some checks failed")}
                        </strong>
                        <ul style={{ margin: "8px 0 0 0", paddingLeft: 20, fontSize: 12 }}>
                          {expansionCopy.text(testResult[p.id]!.checks.map((c) => (
                            <li key={c.name}>
                              {expansionCopy.text(c.ok ? "✓" : "✗")} {expansionCopy.text(c.name.replace(/_/g, " "))}
                              {expansionCopy.text(c.detail ? <span style={{ color: "#92400e" }}>{expansionCopy.text(" — ")}{c.detail}</span> : null)}
                            </li>
                          )))}
                        </ul>
                        {expansionCopy.text(testResult[p.id]!.certNextFingerprint ? (
                          <div style={{ marginTop: 6, fontSize: 11 }}>
                            <span style={mutedStyle}>{expansionCopy.text("Rotation cert fingerprint: ")}</span>
                            <code style={codeStyle}>{testResult[p.id]!.certNextFingerprint}</code>
                          </div>
                        ) : null)}
                      </div>
                    ) : null)}
                  </div>
                ) : null)}

                {/* R8.2.1 — Certificate rotation */}
                {expansionCopy.text(isConfigured(p) ? (
                  <div style={fieldGroupStyle}>
                    <label style={labelStyle}>{expansionCopy.text("Certificate Rotation (Zero-Downtime)")}</label>
                    <p style={{ ...mutedStyle, marginBottom: 8 }}>{expansionCopy.text("Add a secondary certificate before your IdP rotates its signing cert. Both certs will be accepted during the transition window. Once confirmed, promote the new cert to primary.")}</p>

                    {/* Show current cert fingerprints */}
                    <div style={configSummaryStyle}>
                      <div>
                        <span style={mutedStyle}>{expansionCopy.text("Primary cert fingerprint: ")}</span>
                        <code style={codeStyle}>{expansionCopy.text(p.samlCertFingerprint ?? "(not set)")}</code>
                      </div>
                      {expansionCopy.text(p.samlCertNextFingerprint ? (
                        <div style={{ marginTop: 4 }}>
                          <span style={{ ...mutedStyle, color: "#166534" }}>{expansionCopy.text("Rotation cert fingerprint: ")}</span>
                          <code style={{ ...codeStyle, color: "#166534" }}>{p.samlCertNextFingerprint}</code>
                          <span style={{ marginLeft: 8, fontSize: 11, color: "#166534" }}>{expansionCopy.text("(both certs accepted)")}</span>
                        </div>
                      ) : null)}
                    </div>

                    {/* Add next cert */}
                    <div style={{ marginTop: 12 }}>
                      <label
                        style={{ ...labelStyle, fontWeight: 500 }}
                        htmlFor={`sso-next-cert-${p.id}`}
                      >{expansionCopy.text("Add rotation certificate")}</label>
                      <textarea
                        id={`sso-next-cert-${p.id}`}
                        rows={4}
                        placeholder={expansionCopy.text("-----BEGIN CERTIFICATE-----\nMIICxD...\n-----END CERTIFICATE-----\n(PEM or base64-only both accepted)")}
                        value={nextCertPem[p.id] ?? ""}
                        onChange={(e) =>
                          setNextCertPem((prev) => ({ ...prev, [p.id]: e.target.value }))
                        }
                        style={textareaStyle}
                      />
                      <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
                        <Button
                          variant="secondary"
                          size="sm"
                          loading={certBusy[p.id]}
                          disabled={certBusy[p.id] || !(nextCertPem[p.id] ?? "").trim()}
                          aria-describedby={
                            !(nextCertPem[p.id] ?? "").trim() ? `sso-next-cert-reason-${p.id}` : undefined
                          }
                          onClick={() => void handleAddNextCert(p.id)}
                        >
                          {expansionCopy.text(certBusy[p.id] ? "Saving…" : "Add rotation cert")}
                        </Button>
                        {expansionCopy.text(!(nextCertPem[p.id] ?? "").trim() ? (
                          <span id={`sso-next-cert-reason-${p.id}`} style={mutedStyle}>{expansionCopy.text("Paste the IdP's new certificate above to add it.")}</span>
                        ) : null)}
                        {expansionCopy.text(p.samlCertNextFingerprint ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            style={{ color: "#166534", borderColor: "#86efac" }}
                            disabled={certBusy[p.id]}
                            onClick={() => void handlePromoteNextCert(p.id)}
                          >{expansionCopy.text("Promote to primary →")}</Button>
                        ) : null)}
                      </div>
                    </div>

                    {expansionCopy.text(certError[p.id] ? (
                      <div style={{ ...errorBoxStyle, marginTop: 10 }}>{expansionCopy.text(certError[p.id])}</div>
                    ) : null)}
                    {expansionCopy.text(certResult[p.id] ? (
                      <div style={{ ...successBoxStyle, marginTop: 10 }}>{expansionCopy.text(certResult[p.id])}</div>
                    ) : null)}
                  </div>
                ) : null)}

                {/* Ingest IdP metadata */}
                <div style={fieldGroupStyle}>
                  <label style={labelStyle} htmlFor={`sso-metadata-${p.id}`}>
                    {expansionCopy.text(isConfigured(p) ? "Re-ingest IdP Metadata" : "Ingest IdP Metadata")}
                  </label>
                  <p style={{ ...mutedStyle, marginBottom: 6 }}>{expansionCopy.text("Paste the XML metadata document from your Identity Provider. The SSO URL, certificate, NameID format, and EntityID will be extracted automatically.")}</p>
                  <textarea
                    id={`sso-metadata-${p.id}`}
                    rows={6}
                    placeholder={expansionCopy.text("<?xml version=\"1.0\"?><EntityDescriptor ...>...</EntityDescriptor>")}
                    value={metadataXml[p.id] ?? ""}
                    onChange={(e) =>
                      setMetadataXml((prev) => ({ ...prev, [p.id]: e.target.value }))
                    }
                    style={textareaStyle}
                  />
                  <div style={{ display: "flex", gap: 8, marginTop: 8, alignItems: "center", flexWrap: "wrap" }}>
                    <Button
                      variant="primary"
                      size="sm"
                      loading={busy[p.id]}
                      disabled={busy[p.id] || !(metadataXml[p.id] ?? "").trim()}
                      aria-describedby={
                        !(metadataXml[p.id] ?? "").trim() ? `sso-metadata-reason-${p.id}` : undefined
                      }
                      onClick={() => void handleIngest(p.id)}
                    >
                      {expansionCopy.text(busy[p.id] ? "Ingesting…" : "Ingest metadata")}
                    </Button>
                    {/* PV-DIS-003 — the button waits for input; it says so
                        rather than looking broken. */}
                    {expansionCopy.text(!(metadataXml[p.id] ?? "").trim() ? (
                      <span id={`sso-metadata-reason-${p.id}`} style={mutedStyle}>{expansionCopy.text("Paste the IdP metadata XML above to ingest it.")}</span>
                    ) : null)}
                    <a
                      href={loginTestUrl(p.id)}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={testLinkStyle}
                    >{expansionCopy.text("Test SP-initiated login →")}</a>
                  </div>

                  {expansionCopy.text(ingestError[p.id] ? (
                    <div style={{ ...errorBoxStyle, marginTop: 10 }}>{expansionCopy.text(ingestError[p.id])}</div>
                  ) : null)}

                  {expansionCopy.text(ingestResult[p.id] ? (
                    <div style={{ ...successBoxStyle, marginTop: 10 }}>
                      <strong>{expansionCopy.text("Metadata ingested successfully.")}</strong>
                      <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 4 }}>
                        <div>
                          <span style={mutedStyle}>{expansionCopy.text("SSO URL: ")}</span>
                          <code style={codeStyle}>{ingestResult[p.id]!.extracted.ssoUrl}</code>
                        </div>
                        <div>
                          <span style={mutedStyle}>{expansionCopy.text("IdP Entity ID: ")}</span>
                          <code style={codeStyle}>{ingestResult[p.id]!.extracted.entityId}</code>
                        </div>
                        <div>
                          <span style={mutedStyle}>{expansionCopy.text("Cert fingerprint: ")}</span>
                          <code style={codeStyle}>{ingestResult[p.id]!.extracted.certFingerprint}</code>
                        </div>
                        {expansionCopy.text(ingestResult[p.id]!.extracted.nameIdFormat ? (
                          <div>
                            <span style={mutedStyle}>{expansionCopy.text("NameID format: ")}</span>
                            <code style={codeStyle}>{ingestResult[p.id]!.extracted.nameIdFormat}</code>
                          </div>
                        ) : null)}
                        {/* R8.2.2 — show cert expiry immediately after ingest */}
                        <div>
                          <span style={mutedStyle}>{expansionCopy.text("Cert expiry: ")}</span>
                          <code style={{
                            ...codeStyle,
                            color: ingestResult[p.id]!.extracted.certNotAfter
                              ? certExpiryLabel(ingestResult[p.id]!.extracted.certNotAfter).style === "error"
                                ? "#7f1d1d"
                                : certExpiryLabel(ingestResult[p.id]!.extracted.certNotAfter).style === "warn"
                                  ? "#92400e"
                                  : undefined
                              : "#92400e",
                          }}>
                            {certExpiryLabel(ingestResult[p.id]!.extracted.certNotAfter).label}
                          </code>
                        </div>
                      </div>
                    </div>
                  ) : null)}
                </div>
              </>
            ) : null}
          </Card>
        ))
      )}
      </PageSection>
      )}
      {/* P1.4 — step-up modal surfaces only when a destructive SAML
          operation (cert promotion) triggers 401 STEP_UP_REQUIRED.
          Otherwise dormant. */}
      <StepUpModal control={stepUp} />
    </PageShell>
  );
}

// ─── Styles ──────────────────────────────────────────────────────────────────

const sectionTitleStyle: React.CSSProperties = {
  fontSize: 17,
  fontWeight: 600,
  margin: 0,
  display: "flex",
  alignItems: "center",
  gap: 6,
};
const mutedStyle: React.CSSProperties = { fontSize: 13, color: "#64748b", margin: 0 };
const providerHeaderStyle: React.CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "flex-start",
  marginBottom: 16,
  flexWrap: "wrap",
  gap: 8,
};
const fieldGroupStyle: React.CSSProperties = {
  marginTop: 16,
  paddingTop: 16,
  borderTop: "1px solid #f1f5f9",
};
const labelStyle: React.CSSProperties = {
  display: "block",
  fontSize: 13,
  fontWeight: 600,
  color: "#374151",
  marginBottom: 4,
};
const copyRowStyle: React.CSSProperties = {
  display: "flex",
  gap: 8,
  alignItems: "center",
};
const readonlyInputStyle: React.CSSProperties = {
  flex: 1,
  fontFamily: "monospace",
  fontSize: 12,
  padding: "6px 10px",
  border: "1px solid #e2e8f0",
  borderRadius: 6,
  background: "#f8fafc",
  color: "#0f172a",
  minWidth: 0,
};
const textareaStyle: React.CSSProperties = {
  width: "100%",
  fontFamily: "monospace",
  fontSize: 12,
  padding: "8px 10px",
  border: "1px solid #e2e8f0",
  borderRadius: 6,
  resize: "vertical",
  background: "#f8fafc",
  color: "#0f172a",
  boxSizing: "border-box",
};
const configSummaryStyle: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 4,
  padding: "10px 12px",
  background: "#f8fafc",
  border: "1px solid #e2e8f0",
  borderRadius: 8,
  fontSize: 12,
};
const codeStyle: React.CSSProperties = {
  fontFamily: "monospace",
  fontSize: 12,
  color: "#0f172a",
  wordBreak: "break-all",
};
const chipStyle: React.CSSProperties = {
  padding: "2px 6px",
  fontSize: 10,
  fontWeight: 600,
  borderRadius: 999,
  background: "#eff6ff",
  color: "#1e40af",
  border: "1px solid #93c5fd",
  marginLeft: 8,
  fontFamily: "monospace",
};
const errorBoxStyle: React.CSSProperties = {
  padding: 12,
  background: "#fef2f2",
  color: "#7f1d1d",
  border: "1px solid #fecaca",
  borderRadius: 8,
  fontSize: 13,
};
const successBoxStyle: React.CSSProperties = {
  padding: 12,
  background: "#f0fdf4",
  color: "#166534",
  border: "1px solid #86efac",
  borderRadius: 8,
  fontSize: 13,
};
const warnBoxStyle: React.CSSProperties = {
  marginBottom: 12,
  padding: 12,
  background: "#fffbeb",
  color: "#92400e",
  border: "1px solid #fcd34d",
  borderRadius: 8,
  fontSize: 13,
};
const testLinkStyle: React.CSSProperties = {
  fontSize: 13,
  color: "#2563eb",
  textDecoration: "none",
};

function lastTestBannerStyle(status: "PASSED" | "FAILED" | null): React.CSSProperties {
  const base: React.CSSProperties = {
    padding: "8px 12px",
    borderRadius: 6,
    fontSize: 12,
    marginBottom: 8,
    border: "1px solid",
  };
  if (status === "PASSED")
    return { ...base, background: "#f0fdf4", borderColor: "#86efac", color: "#166534" };
  if (status === "FAILED")
    return { ...base, background: "#fef2f2", borderColor: "#fecaca", color: "#7f1d1d" };
  return { ...base, background: "#f8fafc", borderColor: "#e2e8f0", color: "#64748b" };
}

