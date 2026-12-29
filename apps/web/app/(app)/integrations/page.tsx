"use client";
import { confirmationText } from "../../../lib/confirmation-copy";
import { useBusinessCopy as useExpansionCopy } from "../../../lib/business-copy/use-business-copy";

/**
 * Phase 10 — Integration platform admin UI.
 *
 * Lets an OWNER/ADMIN issue & revoke API keys and configure webhook
 * endpoints for the current workspace. Public verify, external intake,
 * and report-v2 do NOT read or write any of this — the page is strictly
 * workspace-internal.
 *
 * Raw API keys and webhook signing secrets are shown EXACTLY ONCE on
 * creation/rotation. We do not store them client-side beyond the lifetime
 * of the disclosure banner; the operator must copy them out themselves.
 */

import type { JSX } from "react";
import { toSafeUserError } from "../../../lib/feedback/toSafeUserError";
import { useEffect, useState } from "react";
import Link from "next/link";

import { apiFetch } from "../../../lib/api";
import { formatUserDate, formatUserDateTime } from "../../../lib/date";
import {
  useTeamId,
  useActiveSpace,
} from "../../../lib/platform-context";
import { PageRouteGate } from "../../../components/navigation/PageRouteGate";
import { useConfirmAction } from "../../../components/ui/ConfirmActionModal";
import {
  StepUpModal,
  isStepUpCancelled,
  useStepUpAction,
} from "../../../components/identity-security/StepUpModal";
import { Button } from "../../../components/ui/Button";
import { identifierLabel } from "@proovra/shared";
import { apiKeyRevocationNote } from "../../../lib/integrations/api-key-revocation";
// PHASE 12 VERTICAL C — durable evidence delivery history, read from the
// server projection rather than from what this browser session happened to
// record.
import { EvidenceDeliveryHistorySection } from "./_sections/EvidenceDeliveryHistorySection";

type ApiKey = {
  id: string;
  teamId: string;
  name: string;
  description: string | null;
  keyPrefix: string;
  scopes: string[];
  status: string;
  createdByUserId: string;
  lastUsedAtUtc: string | null;
  revokedAtUtc: string | null;
  revokedReason: string | null;
  // PHASE 2 — hardening + dual-active rotation surface.
  expiresAtUtc: string | null;
  rotationRequired: boolean;
  ipAllowlist: string[];
  previousKeyPrefix: string | null;
  previousValidUntilUtc: string | null;
  createdAt: string;
};

// PHASE 2 — projection of a single api_credential_usage_log row returned by
// GET /v1/integrations/api-keys/:id/usage. Mirrors `projectApiCredentialUsage`
// on the server (no raw key, no Authorization header, no request body).
type ApiKeyUsageRow = {
  id: string;
  routePath: string;
  method: string;
  action: string;
  statusCode: number;
  success: boolean;
  failureReason: string | null;
  requestId: string | null;
  createdAt: string;
};

type Webhook = {
  id: string;
  teamId: string;
  url: string;
  description: string | null;
  status: string;
  secretPrefix: string;
  eventTypes: string[];
  failureCount: number;
  lastSuccessAtUtc: string | null;
  lastFailureAtUtc: string | null;
  // Phase 4 — dual-signing rotation window. NULL when no rotation is
  // in flight. The previous secret prefix is operator-visible (audit /
  // display only); the previous ciphertext is never projected.
  previousSecretPrefix: string | null;
  previousSecretValidUntilUtc: string | null;
  createdAt: string;
};

// Phase 3 — projection of a single integration_webhook_delivery row
// returned by GET /v1/integrations/webhooks/:id/deliveries. Mirrors
// `projectIntegrationDelivery` on the server (no payload, no signing
// secret, no raw response body beyond the bounded preview the server
// chose to surface).
type WebhookDelivery = {
  id: string;
  endpointId: string;
  teamId: string;
  eventId: string;
  eventType: string;
  status: string;
  attemptCount: number;
  nextAttemptAtUtc: string | null;
  responseStatus: number | null;
  responseBodyPreview: string | null;
  errorMessage: string | null;
  sentAtUtc: string | null;
  failedAtUtc: string | null;
  createdAt: string;
  updatedAt: string;
};

// Phase 3 — canonical test event type literal. Mirrors
// `TEST_EVENT_TYPE` on the server.
const WEBHOOK_TEST_EVENT_TYPE = "webhook.test" as const;

// Phase 6 / closure phase — operator-selectable event types are ONLY those
// with a canonical producer wired into the API process. Each entry here MUST
// correspond to an `emitWebhookEvent({ eventType: "..." })` call site in
// services/api/src/services/**.
//
// Phase closure additions:
//   - notification.failed — wired at the terminal FAILED transition inside
//     the canonical `dispatchDelivery` / `sendEmailNotification` helpers in
//     services/api/src/services/notifications/index.ts. Fires post-commit
//     (the DB row is already FAILED before emit). Payload is bounded:
//     recipient is sha256-hashed and the raw provider error message is
//     dropped — only the bounded `errorCode` sentinel crosses the wire.
//
// Deliberately NOT advertised in this list (no live producer):
//   - evidence.report_generated / evidence.package_generated — produced
//     by the worker (services/worker/src/processor.ts). The worker
//     reaches the API only over an internal HTTP channel
//     (internal-api-client.ts) which is purpose-built for the
//     media-intelligence extract path. Adding a second internal route
//     just to forward webhook emits would introduce a new architectural
//     boundary (per-event blocking HTTP round-trip from a hot worker
//     path) for events that the dispatcher's wildcard subscription
//     (`eventTypes: []`) already cannot serve. Deferred to a future phase
//     where the worker → API emit path is designed end-to-end.
//
// The dispatcher's wildcard subscription (`eventTypes: []`) still
// receives every event the dispatcher fires today, including any
// future-added event type, so existing all-events endpoints are
// unaffected.
const ALL_EVENT_TYPES = [
  "evidence.created",
  "evidence.completed",
  "evidence_request.created",
  "evidence_request.sent",
  "evidence_request.response_received",
  "external_intake.submitted",
  "notification.failed",
  "governance.legal_hold_placed",
  "governance.export_blocked",
] as const;

// PRO-G1-12 — only scopes a live integration route honours. The upload routes
// answer 410, so `integration.evidence.create` authorises nothing; it stays in
// the permission catalog so keys that already carry it still display it.
const COMMON_SCOPES = [
  "integration.evidence.read",
  "integration.intake_link.create",
  "integration.evidence_request.create",
  "integration.evidence_request.read",
] as const;

// Phase 38.9 — wrap in canonical PageRouteGate.
export default function IntegrationsPage() {
  return (
    <PageRouteGate routeId="workspace.integrations">
      <IntegrationsPageInner />
    </PageRouteGate>
  );
}

type IntegrationsDiagnostics = {
  enabled: boolean;
  apiKeySecretBound: boolean;
  apiKeySecretLengthValid: boolean;
  cronSecretBound: boolean;
  reason: "feature_flag_off" | "secret_missing" | null;
  envSourceHint: string;
};

function IntegrationsPageInner() {
  const expansionCopy = useExpansionCopy();
  const teamId = useTeamId();
  // Creating, rotating, revoking and re-pointing a credential or webhook each ask
  // for a fresh step-up. Without this every one of them refused the owner.
  const stepUp = useStepUpAction({ teamId });
  // Admin == OWNER or ADMIN on the active workspace, derived from the
  // canonical ENTERPRISE TENANT MODEL `activeSpace` (phase-37.95
  // non-regression test enforces no new consumers of the deprecated
  // legacy context field). Mirrors the API gate on
  // /v1/integrations/diagnostics — non-admins never see the reason
  // chip even when the disabled panel renders.
  const activeSpace = useActiveSpace();
  const isAdmin =
    activeSpace?.type === "ORGANIZATION"
      ? activeSpace.roleLabel === "OWNER" ||
        activeSpace.roleLabel === "ADMIN"
      : activeSpace?.type === "PERSONAL";
  const [apiKeys, setApiKeys] = useState<ApiKey[] | null>(null);
  const [webhooks, setWebhooks] = useState<Webhook[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // PHASE 7 — admin-only machine-code chip companion to `error`. The
  // raw response payload from `apiFetch` is NEVER surfaced verbatim;
  // only the structured code (when present) is rendered, and only to
  // operators with admin role.
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [diagnostics, setDiagnostics] =
    useState<IntegrationsDiagnostics | null>(null);
  const [disclosed, setDisclosed] = useState<
    | { kind: "api_key"; rawKey: string; name: string }
    | {
        kind: "api_key_rotated";
        rawKey: string;
        name: string;
        previousKeyPrefix: string;
        previousValidUntilUtc: string;
      }
    | { kind: "webhook"; rawSecret: string; url: string }
    // Phase 4 — dual-signing rotation. The disclosure banner shows the
    // new raw secret EXACTLY ONCE and explains that the prior secret
    // keeps signing alongside the new one until the cutoff.
    | {
        kind: "webhook_rotated";
        rawSecret: string;
        url: string;
        previousSecretPrefix: string;
        previousSecretValidUntilUtc: string;
      }
    | null
  >(null);
  const [showCreateKey, setShowCreateKey] = useState(false);
  const [showCreateWebhook, setShowCreateWebhook] = useState(false);
  // PHASE 2 — modal coordination state for revoke (with reason), rotation,
  // expiry editing, and the per-key usage panel. Each is keyed by the api
  // credential id so only the one in focus opens.
  const [revokeReasonForId, setRevokeReasonForId] = useState<string | null>(
    null,
  );
  const [rotateForId, setRotateForId] = useState<string | null>(null);
  // Phase 4 — webhook rotation dialog state. Keyed by endpoint id; null
  // means no modal open. Distinct from `rotateForId` (api credentials)
  // so the two surfaces never collide.
  const [rotateWebhookForId, setRotateWebhookForId] = useState<string | null>(
    null,
  );
  const [expiryForId, setExpiryForId] = useState<string | null>(null);
  const [usageForId, setUsageForId] = useState<string | null>(null);
  const [usageRows, setUsageRows] = useState<ApiKeyUsageRow[] | null>(null);
  const [usageError, setUsageError] = useState<string | null>(null);
  // Phase 3 — webhook deliveries panel state. `expandedHookId` is the
  // id of the endpoint whose deliveries panel is currently visible
  // (only one at a time keeps the network footprint small + the UI
  // simple). `deliveriesByEndpoint` caches the last loaded list so
  // a re-open of the same panel does not re-fetch unless the operator
  // explicitly hits Refresh. Errors and in-flight markers live in
  // separate maps keyed by endpoint id so an error rendering one
  // endpoint never bleeds into another.
  const [expandedHookId, setExpandedHookId] = useState<string | null>(null);
  const [deliveriesByEndpoint, setDeliveriesByEndpoint] = useState<
    Record<string, WebhookDelivery[] | undefined>
  >({});
  const [deliveriesLoadingFor, setDeliveriesLoadingFor] = useState<
    string | null
  >(null);
  const [deliveriesErrorByEndpoint, setDeliveriesErrorByEndpoint] = useState<
    Record<string, string | undefined>
  >({});
  const [retryingDeliveryId, setRetryingDeliveryId] = useState<string | null>(
    null,
  );
  const [sendingTestForId, setSendingTestForId] = useState<string | null>(null);
  // BATCH J — cancel a scheduled redelivery. One in flight at a time; the
  // outcome is reported inside the endpoint's own deliveries panel.
  const [cancellingDeliveryId, setCancellingDeliveryId] = useState<string | null>(null);
  const [deliveryActionByEndpoint, setDeliveryActionByEndpoint] = useState<
    Record<string, { tone: "status" | "alert"; text: string } | undefined>
  >({});
  const { confirm } = useConfirmAction();

useEffect(() => {
    if (!teamId) return;
    void loadAll(teamId);
  }, [teamId]);

  // When the page transitions into the disabled state AND the current user
  // is an admin of the workspace, fetch the safe diagnostics payload so the
  // disabled panel can render the reason chip. Non-admins skip the call —
  // the backend would reject them with 403 anyway.
  useEffect(() => {
    if (error !== "INTEGRATIONS_DISABLED") return;
    if (!teamId || !isAdmin) return;
    let cancelled = false;
    (async () => {
      try {
        const res: { diagnostics: IntegrationsDiagnostics } = await apiFetch(
          `/v1/integrations/diagnostics?teamId=${encodeURIComponent(teamId)}`,
          { method: "GET" },
        );
        if (!cancelled) setDiagnostics(res.diagnostics);
      } catch {
        // Best-effort. If diagnostics fails we still render the panel
        // without the reason chip — never surface the diagnostics error
        // to normal users.
        if (!cancelled) setDiagnostics(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [error, teamId, isAdmin]);

  async function loadAll(workspaceId: string) {
    try {
      const [keys, hooks]: [
        { apiKeys: ApiKey[] },
        { webhooks: Webhook[] },
      ] = await Promise.all([
        apiFetch(
          `/v1/integrations/api-keys?teamId=${encodeURIComponent(workspaceId)}`,
          { method: "GET" },
        ),
        apiFetch(
          `/v1/integrations/webhooks?teamId=${encodeURIComponent(workspaceId)}`,
          { method: "GET" },
        ),
      ]);
      setApiKeys(keys.apiKeys ?? []);
      setWebhooks(hooks.webhooks ?? []);
      setError(null);
      setErrorCode(null);
    } catch (err) {
      // PRODUCTION FIX: previously this catch surfaced the raw apiFetch
      // error message verbatim, which made the operator see a JSON-style
      // string ("INTEGRATIONS_DISABLED secret_missing") in the error
      // banner. Detect the structured FEATURE_DISABLED code on ApiError
      // and switch to the disabled-state marker that renders a clean
      // panel below. All other errors keep the original message path.
      const e = err as { code?: string; message?: string };
      if (e?.code === "INTEGRATIONS_DISABLED") {
        setError("INTEGRATIONS_DISABLED");
        setErrorCode(null);
      } else {
        setError(toSafeUserError(e, { message: "Could not load integrations." }).message);
        // PHASE 7 — captured for the admin-only chip; never rendered to
        // non-admins. Never includes the body.
        setErrorCode(typeof e?.code === "string" ? e.code : null);
      }
    }
  }

  async function createApiKey(form: {
    name: string;
    description: string;
    scopes: string[];
  }) {
    if (!teamId) return;
    try {
      const res: { apiKey: ApiKey; rawKey: string } = await stepUp.runStepUpAction((stepUpHeaders) =>
        apiFetch(
        "/v1/integrations/api-keys",
        {
          method: "POST",
          headers: { "content-type": "application/json", ...(stepUpHeaders ?? {}) },
          body: JSON.stringify({
            teamId,
            name: form.name,
            description: form.description || null,
            scopes: form.scopes,
          }),
        },
      ),
      );
      setApiKeys((prev) => (prev ? [res.apiKey, ...prev] : [res.apiKey]));
      setDisclosed({
        kind: "api_key",
        rawKey: res.rawKey,
        name: res.apiKey.name,
      });
      setShowCreateKey(false);
    } catch (err) {
      if (isStepUpCancelled(err)) return;
      const e = err as { message?: string };
      alert(apiKeyLimitMessage(err) ?? toSafeUserError(e, { message: "Could not create API key." }).message);
    }
  }

  // PHASE 2 — revoke now opens the structured RevokeApiKeyDialog so the
  // operator can attach an audit-grade reason; the dialog submits via this
  // handler. The reason is persisted on the api credential row AND in the
  // TeamActivity audit event (emitted server-side).
  async function submitRevokeApiKey(id: string, reason: string) {
    if (!teamId) return;
    try {
      const res: { apiKey: ApiKey } = await stepUp.runStepUpAction((stepUpHeaders) =>
        apiFetch(
        `/v1/integrations/api-keys/${id}/revoke`,
        {
          method: "POST",
          headers: { "content-type": "application/json", ...(stepUpHeaders ?? {}) },
          body: JSON.stringify({
            teamId,
            reason: reason.trim().length === 0 ? null : reason.trim(),
          }),
        },
      ),
      );
      setApiKeys((prev) =>
        prev ? prev.map((k) => (k.id === id ? res.apiKey : k)) : prev,
      );
      setRevokeReasonForId(null);
    } catch (err) {
      if (isStepUpCancelled(err)) return;
      const e = err as { message?: string };
      alert(toSafeUserError(e, { message: "Could not revoke key." }).message);
    }
  }

  // PHASE 2 — true dual-active rotation. New raw key is shown EXACTLY ONCE
  // via the disclosure banner; the prior key remains valid for the grace
  // window. We surface both pieces of context to the operator so they
  // know how long they have to swap clients over.
  async function submitRotateApiKey(id: string, graceMinutes: number) {
    if (!teamId) return;
    try {
      const res: {
        apiKey: ApiKey;
        rawKey: string;
        previousKeyPrefix: string;
        previousValidUntilUtc: string;
      } = await stepUp.runStepUpAction((stepUpHeaders) =>
        apiFetch(`/v1/integrations/api-keys/${id}/rotate`, {
        method: "POST",
        headers: { "content-type": "application/json", ...(stepUpHeaders ?? {}) },
        body: JSON.stringify({ teamId, graceMinutes }),
      }),
      );
      setApiKeys((prev) =>
        prev ? prev.map((k) => (k.id === id ? res.apiKey : k)) : prev,
      );
      setDisclosed({
        kind: "api_key_rotated",
        rawKey: res.rawKey,
        name: res.apiKey.name,
        previousKeyPrefix: res.previousKeyPrefix,
        previousValidUntilUtc: res.previousValidUntilUtc,
      });
      setRotateForId(null);
    } catch (err) {
      if (isStepUpCancelled(err)) return;
      const e = err as { message?: string };
      alert(toSafeUserError(e, { message: "Could not rotate key." }).message);
    }
  }

  // PHASE 2 — expiry management. Passing `null` clears expiry. ISO datetime
  // string sets it. Both branches emit an integration.api_key.expiry_changed
  // audit event server-side.
  async function submitApiKeyExpiry(
    id: string,
    expiresAtUtc: string | null,
  ) {
    if (!teamId) return;
    try {
      const res: { apiKey: ApiKey } = await stepUp.runStepUpAction((stepUpHeaders) =>
        apiFetch(
        `/v1/integrations/api-keys/${id}`,
        {
          method: "PATCH",
          headers: { "content-type": "application/json", ...(stepUpHeaders ?? {}) },
          body: JSON.stringify({ teamId, expiresAtUtc }),
        },
      ),
      );
      setApiKeys((prev) =>
        prev ? prev.map((k) => (k.id === id ? res.apiKey : k)) : prev,
      );
      setExpiryForId(null);
    } catch (err) {
      if (isStepUpCancelled(err)) return;
      const e = err as { message?: string };
      alert(toSafeUserError(e, { message: "Could not update expiry." }).message);
    }
  }

  // PHASE 2 — Usage details panel. Lazy-fetches usage rows the first time
  // the panel opens for a given credential id, then re-uses them until the
  // panel closes or a different credential id is opened.
  async function openUsageFor(id: string) {
    if (!teamId) return;
    setUsageForId(id);
    setUsageRows(null);
    setUsageError(null);
    try {
      const res: { usage: ApiKeyUsageRow[] } = await apiFetch(
        `/v1/integrations/api-keys/${id}/usage?teamId=${encodeURIComponent(teamId)}`,
        { method: "GET" },
      );
      setUsageRows(res.usage ?? []);
    } catch (err) {
      const e = err as { message?: string };
      setUsageError(toSafeUserError(e, { message: "Could not load usage." }).message);
    }
  }

  async function createWebhook(form: {
    url: string;
    description: string;
    eventTypes: string[];
  }) {
    if (!teamId) return;
    try {
      const res: { webhook: Webhook; rawSecret: string } = await stepUp.runStepUpAction((stepUpHeaders) =>
        apiFetch(
        "/v1/integrations/webhooks",
        {
          method: "POST",
          headers: { "content-type": "application/json", ...(stepUpHeaders ?? {}) },
          body: JSON.stringify({
            teamId,
            url: form.url,
            description: form.description || null,
            eventTypes: form.eventTypes,
          }),
        },
      ),
      );
      setWebhooks((prev) => (prev ? [res.webhook, ...prev] : [res.webhook]));
      setDisclosed({
        kind: "webhook",
        rawSecret: res.rawSecret,
        url: res.webhook.url,
      });
      setShowCreateWebhook(false);
    } catch (err) {
      if (isStepUpCancelled(err)) return;
      const e = err as { message?: string };
      alert(toSafeUserError(e, { message: "Could not create webhook." }).message);
    }
  }

  // Phase 4 — dual-signing rotation. The grace window comes from
  // `RotateWebhookDialog`; the prior signing secret stays valid for
  // `graceMinutes` and the dispatcher emits BOTH signatures in the
  // `X-Proovra-Signature` header during the window. The disclosure
  // banner shows the new raw secret EXACTLY ONCE.
  async function submitRotateWebhookSecret(
    id: string,
    url: string,
    graceMinutes: number,
  ) {
    if (!teamId) return;
    try {
      const res: {
        webhook: Webhook;
        rawSecret: string;
        previousSecretPrefix: string;
        previousSecretValidUntilUtc: string;
      } = await stepUp.runStepUpAction((stepUpHeaders) =>
        apiFetch(`/v1/integrations/webhooks/${id}/rotate-secret`, {
        method: "POST",
        headers: { "content-type": "application/json", ...(stepUpHeaders ?? {}) },
        body: JSON.stringify({ teamId, graceMinutes }),
      }),
      );
      setWebhooks((prev) =>
        prev ? prev.map((w) => (w.id === id ? res.webhook : w)) : prev,
      );
      setDisclosed({
        kind: "webhook_rotated",
        rawSecret: res.rawSecret,
        url,
        previousSecretPrefix: res.previousSecretPrefix,
        previousSecretValidUntilUtc: res.previousSecretValidUntilUtc,
      });
      setRotateWebhookForId(null);
    } catch (err) {
      if (isStepUpCancelled(err)) return;
      const e = err as { message?: string };
      alert(toSafeUserError(e, { message: "Could not rotate secret." }).message);
    }
  }

  async function disableWebhook(id: string) {
    if (!teamId) return;
    const ok = await confirm({
      title: confirmationText("Disable this webhook?", expansionCopy.locale),
      description:
        confirmationText("Subscribers will stop receiving events from this endpoint until it is re-enabled.", expansionCopy.locale),
      confirmLabel: confirmationText("Disable webhook", expansionCopy.locale),
      tone: "warning",
      testId: "integrations-webhook-disable",
    });
    if (!ok) return;
    try {
      const res: { webhook: Webhook } = await stepUp.runStepUpAction((stepUpHeaders) =>
        apiFetch(
        `/v1/integrations/webhooks/${id}/disable`,
        {
          method: "POST",
          headers: { "content-type": "application/json", ...(stepUpHeaders ?? {}) },
          body: JSON.stringify({ teamId }),
        },
      ),
      );
      setWebhooks((prev) =>
        prev ? prev.map((w) => (w.id === id ? res.webhook : w)) : prev,
      );
    } catch (err) {
      if (isStepUpCancelled(err)) return;
      const e = err as { message?: string };
      alert(toSafeUserError(e, { message: "Could not disable webhook." }).message);
    }
  }

  // Phase 3 — re-enable a DISABLED endpoint. The canonical path is
  // PUT /v1/integrations/webhooks/:id with status=ACTIVE — there is
  // no separate /enable route. This wrapper keeps the UI symmetric
  // with `disableWebhook` so the operator does not have to know.
  async function enableWebhook(id: string) {
    if (!teamId) return;
    const ok = await confirm({
      title: confirmationText("Re-enable this webhook?", expansionCopy.locale),
      description:
        confirmationText("Subscribers will start receiving events again. The signing secret is unchanged — receivers do not need to update anything.", expansionCopy.locale),
      confirmLabel: confirmationText("Enable webhook", expansionCopy.locale),
      tone: "neutral",
      testId: "integrations-webhook-enable",
    });
    if (!ok) return;
    try {
      const res: { webhook: Webhook } = await stepUp.runStepUpAction((stepUpHeaders) =>
        apiFetch(
        `/v1/integrations/webhooks/${id}`,
        {
          method: "PUT",
          headers: { "content-type": "application/json", ...(stepUpHeaders ?? {}) },
          body: JSON.stringify({ teamId, status: "ACTIVE" }),
        },
      ),
      );
      setWebhooks((prev) =>
        prev ? prev.map((w) => (w.id === id ? res.webhook : w)) : prev,
      );
    } catch (err) {
      if (isStepUpCancelled(err)) return;
      const e = err as { message?: string };
      alert(toSafeUserError(e, { message: "Could not enable webhook." }).message);
    }
  }

  // Phase 3 — load the most recent 25 deliveries for an endpoint and
  // open the deliveries panel. If the panel is already open for the
  // same endpoint, this is treated as a refresh.
  async function openDeliveriesPanel(id: string) {
    if (!teamId) return;
    setExpandedHookId(id);
    setDeliveriesLoadingFor(id);
    setDeliveriesErrorByEndpoint((prev) => ({ ...prev, [id]: undefined }));
    try {
      const res: { deliveries: WebhookDelivery[] } = await apiFetch(
        `/v1/integrations/webhooks/${encodeURIComponent(id)}/deliveries?teamId=${encodeURIComponent(teamId)}&limit=25`,
        { method: "GET" },
      );
      setDeliveriesByEndpoint((prev) => ({
        ...prev,
        [id]: res.deliveries ?? [],
      }));
    } catch (err) {
      // Surface ONLY the operator-readable message; never a raw JSON
      // blob. The deliveries panel renders a styled error chip.
      const e = err as { message?: string };
      setDeliveriesErrorByEndpoint((prev) => ({
        ...prev,
        [id]: toSafeUserError(e, { message: "Could not load deliveries." }).message,
      }));
    } finally {
      setDeliveriesLoadingFor((cur) => (cur === id ? null : cur));
    }
  }

  function closeDeliveriesPanel() {
    setExpandedHookId(null);
  }

  // Phase 3 — Retry a FAILED / RETRY_SCHEDULED delivery. The button
  // is disabled while the request is in flight so an operator cannot
  // double-click. On success we splice the updated row into the
  // cached list rather than re-fetching the whole panel.
  async function retryWebhookDelivery(
    endpointId: string,
    deliveryId: string,
  ) {
    if (!teamId) return;
    setRetryingDeliveryId(deliveryId);
    try {
      const res: { delivery: WebhookDelivery } = await stepUp.runStepUpAction((stepUpHeaders) =>
        apiFetch(
        `/v1/integrations/webhook-deliveries/${encodeURIComponent(deliveryId)}/retry`,
        {
          method: "POST",
          headers: { "content-type": "application/json", ...(stepUpHeaders ?? {}) },
          body: JSON.stringify({ teamId }),
        },
      ),
      );
      setDeliveriesByEndpoint((prev) => {
        const list = prev[endpointId];
        if (!list) return prev;
        return {
          ...prev,
          [endpointId]: list.map((d) =>
            d.id === deliveryId ? res.delivery : d,
          ),
        };
      });
    } catch (err) {
      if (isStepUpCancelled(err)) return;
      const e = err as { message?: string };
      alert(toSafeUserError(e, { message: "Could not retry delivery." }).message);
    } finally {
      setRetryingDeliveryId((cur) => (cur === deliveryId ? null : cur));
    }
  }

  // BATCH J — POST /v1/integrations/webhook-deliveries/:id/cancel.
  // Valid only for RETRY_SCHEDULED; it is the one way to stop a scheduled
  // redelivery without disabling the whole endpoint. Confirmed first, then
  // announced only after the delivery is reread from
  // GET /v1/integrations/webhook-deliveries/:id and shows CANCELLED.
  async function cancelWebhookDeliveryRetry(endpointId: string, delivery: WebhookDelivery) {
    if (!teamId || cancellingDeliveryId) return;
    setDeliveryActionByEndpoint((prev) => ({ ...prev, [endpointId]: undefined }));
    const ok = await confirm({
      title: confirmationText("Cancel the scheduled retry?", expansionCopy.locale),
      description: `The ${deliveryStatusLabel(delivery.eventType)} event will not be sent to this endpoint again. The delivery is recorded as cancelled; the endpoint stays active for new events. This cannot be undone.`,
      confirmLabel: confirmationText("Cancel retry", expansionCopy.locale),
      cancelLabel: confirmationText("Keep retry", expansionCopy.locale),
      tone: "warning",
      testId: "integrations-webhook-delivery-cancel",
    });
    if (!ok) return;
    setCancellingDeliveryId(delivery.id);
    const report = (tone: "status" | "alert", text: string) =>
      setDeliveryActionByEndpoint((prev) => ({ ...prev, [endpointId]: { tone, text } }));
    let written = false;
    try {
      await apiFetch(
        `/v1/integrations/webhook-deliveries/${encodeURIComponent(delivery.id)}/cancel`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ teamId }),
        },
      );
      written = true;
      const reread: { delivery: WebhookDelivery } = await apiFetch(
        `/v1/integrations/webhook-deliveries/${encodeURIComponent(delivery.id)}?teamId=${encodeURIComponent(teamId)}`,
        { method: "GET" },
      );
      setDeliveriesByEndpoint((prev) => {
        const list = prev[endpointId];
        if (!list) return prev;
        return {
          ...prev,
          [endpointId]: list.map((d) => (d.id === delivery.id ? { ...d, ...reread.delivery } : d)),
        };
      });
      if (reread.delivery.status === "CANCELLED") {
        report("status", "Scheduled retry cancelled and confirmed from the saved delivery record.");
      } else {
        report(
          "alert",
          `The cancel was sent, but the delivery now shows as ${deliveryStatusLabel(reread.delivery.status)}. Refresh the deliveries to check.`,
        );
      }
    } catch (err) {
      const e = err as { statusCode?: number; code?: string };
      if (written) {
        report("alert", "The cancel was sent, but the delivery could not be reloaded to confirm it. Refresh the deliveries.");
      } else if (e?.statusCode === 409 || e?.code === "delivery_not_cancellable") {
        report("alert", "This delivery was already sent or finished, so there was no scheduled retry to cancel. The list has been refreshed.");
        void openDeliveriesPanel(endpointId);
      } else if (e?.statusCode === 404) {
        report("alert", "This delivery no longer exists in this workspace. Refresh the deliveries.");
      } else if (e?.statusCode === 403) {
        report("alert", "Your role cannot manage webhook deliveries in this workspace.");
      } else {
        report("alert", toSafeUserError(e, { message: "The scheduled retry could not be cancelled. Try again." }).message);
      }
    } finally {
      setCancellingDeliveryId(null);
    }
  }

  // Phase 3 — Send a synthetic test event to the endpoint. The
  // request body is intentionally empty (`{}`) — the server fills in
  // the canonical kind="test" payload. We then refresh the
  // deliveries panel so the operator sees the new row at the top.
  async function sendWebhookTestEvent(id: string) {
    if (!teamId) return;
    setSendingTestForId(id);
    try {
      const res: { deliveryId: string; eventId: string } = await stepUp.runStepUpAction((stepUpHeaders) =>
        apiFetch(
        `/v1/integrations/webhooks/${encodeURIComponent(id)}/test`,
        {
          method: "POST",
          headers: { "content-type": "application/json", ...(stepUpHeaders ?? {}) },
          body: JSON.stringify({ teamId }),
        },
      ),
      );
      // Ensure the deliveries panel is open for this endpoint so the
      // operator can see the result of their test event immediately.
      await openDeliveriesPanel(id);
      // Voiding the returned ids — they are surfaced via the
      // freshly-loaded deliveries list. We could highlight the row,
      // but keeping the UI simple is the safer baseline.
      void res.deliveryId;
      void res.eventId;
    } catch (err) {
      if (isStepUpCancelled(err)) return;
      const e = err as { message?: string };
      alert(toSafeUserError(e, { message: "Could not send test event." }).message);
    } finally {
      setSendingTestForId((cur) => (cur === id ? null : cur));
    }
  }

  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} style={pageStyle}>
      <StepUpModal control={stepUp} />
      <header>
        <h1 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={titleStyle}>{expansionCopy.text("Integrations")}</h1>
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={mutedStyle}>{expansionCopy.text("API keys authenticate machine-to-machine access to the workspace. Webhook endpoints receive event notifications. Keys and signing secrets are shown exactly once at creation — capture them then and store them in your own credential vault.")}</p>
      </header>

      {expansionCopy.text(error === "INTEGRATIONS_DISABLED" ? (
        <IntegrationsDisabledPanel
          isAdmin={isAdmin}
          diagnostics={diagnostics}
        />
      ) : error ? (
        // PHASE 7 — typed error surface. The raw apiFetch error message
        // is already operator-readable (the server emits stable codes
        // like "credential_not_found" and never raw JSON envelopes); but
        // we belt-and-braces the rendering by stripping any accidental
        // JSON-looking payload before showing it to a non-admin. Admins
        // additionally see the machine code chip when the apiFetch
        // error carried one.
        <IntegrationsErrorBanner
          message={error}
          code={errorCode}
          isAdmin={isAdmin}
        />
      ) : null)}

      {expansionCopy.text(disclosed ? (
        <DisclosureBanner
          disclosed={disclosed}
          onClose={() => setDisclosed(null)}
        />
      ) : null)}

      {expansionCopy.text(!teamId ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={mutedStyle}>{expansionCopy.text("Switch to a workspace to manage integrations.")}</p>
      ) : (
        <>
          <PageStatusBanner
            disabled={error === "INTEGRATIONS_DISABLED"}
            webhooks={webhooks}
          />
          <HealthSummary teamId={teamId} />
          <EvidenceDeliveryHistorySection />
          <SignatureDocsPanel />
          {/* Phase 4 (UI) — page-level link into the full Team Activity
              timeline. Admin-only because Team Activity is itself an
              admin-gated surface. We use the canonical /teams/<teamId>
              page (no new infra) and pass the Phase-2 filter param so
              the timeline lands pre-scoped to integration events. */}
          {expansionCopy.text(isAdmin ? (
            <p
              style={{ marginTop: 8, fontSize: 13 }}
              data-testid="integrations-view-all-activity-wrapper"
            >
              <Link data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                href={`/teams/${encodeURIComponent(teamId)}?activityTarget=integration`}
                title={expansionCopy.text("Opens the full workspace activity timeline filtered to integration events.")}
                data-testid="integrations-view-all-activity-link"
                style={{ color: "#0369a1", textDecoration: "underline" }}
              >{expansionCopy.text("View all integration activity")}</Link>
            </p>
          ) : null)}

          <section style={cardStyle} data-testid="integrations-api-keys-section">
            <div style={cardHeaderStyle}>
              <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={sectionTitleStyle}>{expansionCopy.text("API keys")}</h2>
              <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                type="button"
                style={primaryButtonStyle}
                onClick={() => setShowCreateKey(true)}
              >{expansionCopy.text("New API key")}</button>
            </div>
            {expansionCopy.text(apiKeys === null ? (
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={mutedStyle}>{expansionCopy.text("Loading…")}</p>
            ) : apiKeys.length === 0 ? (
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                style={mutedStyle}
                data-testid="integrations-api-keys-empty-state"
              >{expansionCopy.text("No API keys yet. Create your first key to integrate with the Proovra API.")}</p>
            ) : (
              <ApiKeysTable
                rows={apiKeys}
                teamId={teamId}
                onRevoke={(id) => setRevokeReasonForId(id)}
                onRotate={(id) => setRotateForId(id)}
                onExpiry={(id) => setExpiryForId(id)}
                onUsage={(id) => void openUsageFor(id)}
              />
            ))}
          </section>

          <section style={cardStyle}>
            <div style={cardHeaderStyle}>
              <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={sectionTitleStyle}>{expansionCopy.text("Webhook endpoints")}</h2>
              <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                type="button"
                style={primaryButtonStyle}
                onClick={() => setShowCreateWebhook(true)}
              >{expansionCopy.text("New webhook")}</button>
            </div>
            {expansionCopy.text(webhooks === null ? (
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={mutedStyle}>{expansionCopy.text("Loading…")}</p>
            ) : webhooks.length === 0 ? (
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                style={mutedStyle}
                data-testid="integrations-webhooks-empty-state"
              >{expansionCopy.text("No webhook endpoints yet. Receive event notifications when evidence is captured, finalized, or requested.")}</p>
            ) : (
              <ul style={listStyle} data-testid="integrations-webhooks-list">
                {expansionCopy.text(webhooks.map((w) => {
                  const isExpanded = expandedHookId === w.id;
                  return (
                    <li
                      key={w.id}
                      style={{
                        ...rowStyle,
                        flexDirection: "column",
                        alignItems: "stretch",
                      }}
                      data-testid={`integrations-webhook-row-${w.id}`}
                    >
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 12,
                          width: "100%",
                        }}
                      >
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div
                            style={{
                              fontWeight: 600,
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {w.url}
                          </div>
                          <div style={mutedStyle}>
                            <code>{w.secretPrefix}{expansionCopy.text("…")}</code>
                            {expansionCopy.text(" · ")}
                            {expansionCopy.text(w.eventTypes.length === 0
                              ? "All events"
                              : `${w.eventTypes.length} event type${w.eventTypes.length === 1 ? "" : "s"}`)}{expansionCopy.text(" ")}{expansionCopy.text("· failures: ")}{w.failureCount}
                            {expansionCopy.text(w.lastSuccessAtUtc
                              ? ` · last success ${formatUserDateTime(w.lastSuccessAtUtc)}`
                              : "")}
                          </div>
                          {/* Phase 4 — rotation history surface. While the
                              previous secret is still inside its grace window
                              we show the prior prefix + cutoff so the
                              operator knows receivers have until <cutoff> to
                              switch over. */}
                          {expansionCopy.text(w.previousSecretPrefix &&
                          w.previousSecretValidUntilUtc ? (
                            <div
                              style={{
                                ...mutedStyle,
                                color: "#0369a1",
                              }}
                              data-testid={`integrations-webhook-grace-${w.id}`}
                            >{expansionCopy.text("Previous secret")}{expansionCopy.text(" ")}
                              <code>{w.previousSecretPrefix}{expansionCopy.text("…")}</code>{expansionCopy.text(" still signing until")}{expansionCopy.text(" ")}
                              {formatUserDateTime(
                                w.previousSecretValidUntilUtc,
                              )}
                            </div>
                          ) : null)}
                        </div>
                        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={statusBadgeStyle(w.status)}>
                          {expansionCopy.text(deliveryStatusLabel(w.status))}
                        </span>
                        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                          type="button"
                          style={secondaryButtonStyle}
                          onClick={() =>
                            isExpanded
                              ? closeDeliveriesPanel()
                              : void openDeliveriesPanel(w.id)
                          }
                          data-testid={`integrations-webhook-deliveries-toggle-${w.id}`}
                          aria-expanded={isExpanded}
                        >
                          {expansionCopy.text(isExpanded ? "Hide deliveries" : "Deliveries")}
                        </button>
                        {expansionCopy.text(w.status === "ACTIVE" ? (
                          <>
                            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                              type="button"
                              style={secondaryButtonStyle}
                              disabled={sendingTestForId === w.id}
                              onClick={() => void sendWebhookTestEvent(w.id)}
                              data-testid={`integrations-webhook-test-${w.id}`}
                            >
                              {expansionCopy.text(sendingTestForId === w.id
                                ? "Sending…"
                                : "Send test")}
                            </button>
                            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                              type="button"
                              style={secondaryButtonStyle}
                              onClick={() => setRotateWebhookForId(w.id)}
                              data-testid={`integrations-webhook-rotate-${w.id}`}
                            >{expansionCopy.text("Rotate secret")}</button>
                            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                              type="button"
                              style={secondaryButtonStyle}
                              onClick={() => disableWebhook(w.id)}
                            >{expansionCopy.text("Disable")}</button>
                          </>
                        ) : (
                          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                            type="button"
                            style={secondaryButtonStyle}
                            onClick={() => void enableWebhook(w.id)}
                            data-testid={`integrations-webhook-enable-${w.id}`}
                          >{expansionCopy.text("Enable")}</button>
                        ))}
                      </div>
                      {expansionCopy.text(isExpanded ? (
                        <WebhookDeliveriesPanel
                          endpointId={w.id}
                          deliveries={deliveriesByEndpoint[w.id]}
                          loading={deliveriesLoadingFor === w.id}
                          error={deliveriesErrorByEndpoint[w.id] ?? null}
                          retryingDeliveryId={retryingDeliveryId}
                          onRefresh={() => void openDeliveriesPanel(w.id)}
                          onRetry={(deliveryId) =>
                            void retryWebhookDelivery(w.id, deliveryId)
                          }
                          cancellingDeliveryId={cancellingDeliveryId}
                          onCancelRetry={(delivery) =>
                            void cancelWebhookDeliveryRetry(w.id, delivery)
                          }
                          actionMessage={deliveryActionByEndpoint[w.id] ?? null}
                          onSendTest={
                            w.status === "ACTIVE"
                              ? () => void sendWebhookTestEvent(w.id)
                              : null
                          }
                          sendingTest={sendingTestForId === w.id}
                        />
                      ) : null)}
                      {/* Phase 4 (UI) — Rotation & activity disclosure.
                          Lazy-loaded, default-collapsed, reuses the
                          canonical TeamActivity feed via the Phase-2
                          filter route. Failures stay local to this panel
                          and do NOT block the rest of the card. */}
                      {expansionCopy.text(teamId ? (
                        <WebhookRotationAndActivityPanel
                          teamId={teamId}
                          webhookEndpointId={w.id}
                        />
                      ) : null)}
                    </li>
                  );
                }))}
              </ul>
            ))}
          </section>
        </>
      ))}

      {expansionCopy.text(showCreateKey ? (
        <CreateApiKeyDialog
          onCancel={() => setShowCreateKey(false)}
          onCreate={createApiKey}
        />
      ) : null)}
      {expansionCopy.text(showCreateWebhook ? (
        <CreateWebhookDialog
          onCancel={() => setShowCreateWebhook(false)}
          onCreate={createWebhook}
        />
      ) : null)}
      {expansionCopy.text(revokeReasonForId ? (
        <RevokeApiKeyDialog
          credential={apiKeys?.find((k) => k.id === revokeReasonForId) ?? null}
          onCancel={() => setRevokeReasonForId(null)}
          onSubmit={(reason) =>
            void submitRevokeApiKey(revokeReasonForId, reason)
          }
        />
      ) : null)}
      {expansionCopy.text(rotateForId ? (
        <RotateApiKeyDialog
          credential={apiKeys?.find((k) => k.id === rotateForId) ?? null}
          onCancel={() => setRotateForId(null)}
          onSubmit={(graceMinutes) =>
            void submitRotateApiKey(rotateForId, graceMinutes)
          }
        />
      ) : null)}
      {expansionCopy.text(rotateWebhookForId ? (
        <RotateWebhookDialog
          webhook={
            webhooks?.find((w) => w.id === rotateWebhookForId) ?? null
          }
          onCancel={() => setRotateWebhookForId(null)}
          onSubmit={(graceMinutes) => {
            const hook = webhooks?.find((w) => w.id === rotateWebhookForId);
            if (!hook) return;
            void submitRotateWebhookSecret(hook.id, hook.url, graceMinutes);
          }}
        />
      ) : null)}
      {expansionCopy.text(expiryForId ? (
        <ApiKeyExpiryDialog
          credential={apiKeys?.find((k) => k.id === expiryForId) ?? null}
          onCancel={() => setExpiryForId(null)}
          onSubmit={(value) => void submitApiKeyExpiry(expiryForId, value)}
        />
      ) : null)}
      {expansionCopy.text(usageForId ? (
        <ApiKeyUsageDialog
          credential={apiKeys?.find((k) => k.id === usageForId) ?? null}
          rows={usageRows}
          error={usageError}
          onClose={() => {
            setUsageForId(null);
            setUsageRows(null);
            setUsageError(null);
          }}
        />
      ) : null)}
    </div>
  );
}

// -----------------------------------------------------------------------------
// PHASE 5 — Health summary card.
//
// Fetches GET /v1/integrations/health every 60s and renders a tile per
// metric. EVERY value is sourced from the server snapshot — there is
// no derivation on the client. Fields that the server omits
// (an average-latency tile, intentionally absent because the deliveries
// table has no per-delivery latency column) are never rendered as
// zero or "Loading"; they simply do not appear.
//
// Display rules:
//   - A metric that is `null` on the server renders as the canonical
//     "—" placeholder, NOT "0" and NOT "Loading".
//   - A workspace with literally zero activity (no api keys, no
//     webhooks, no deliveries) renders the empty-state copy
//     "No activity in this workspace yet." rather than a wall of zeros.
//   - While the FIRST fetch is in flight we show "Loading…". After the
//     first successful response we never show "Loading…" again — even
//     during background refreshes we keep the last good values visible
//     so the dashboard never flickers.
// -----------------------------------------------------------------------------

// PHASE 5 — exact shape of the snapshot returned by GET /v1/integrations/health.
// Mirrors `IntegrationsHealthSnapshot` in integration-health.service.ts.
//
// Phase closure — `averageLatencyMsLast24h` is sourced from the new
// `response_duration_ms` column the dispatcher writes around each
// outbound HTTP attempt. Rows that never issued the outbound fetch
// (e.g. signing_key_unavailable) leave the column NULL and are
// excluded from the average. When no row in the window has a non-null
// duration the field is `null` and renders as the canonical "—"
// placeholder — NEVER "0 ms", which would falsely imply free latency.
type IntegrationsHealthSnapshot = {
  teamId: string;
  generatedAtUtc: string;
  windowHours: number;
  activeApiKeys: number;
  revokedApiKeys: number;
  keysUsedLast24h: number;
  activeWebhooks: number;
  disabledWebhooks: number;
  deliveriesLast24h: number;
  successRateLast24h: number | null;
  failedDeliveriesLast24h: number;
  endpointsCurrentlyFailing: number;
  pendingOrRetryScheduledCount: number;
  oldestPendingDeliveryAt: string | null;
  lastSuccessfulDeliveryAt: string | null;
  lastFailedDeliveryAt: string | null;
  averageLatencyMsLast24h: number | null;
};

// PHASE 5 — auto-refresh interval. Reuses a plain useEffect interval;
// no shared polling primitive existed in this surface area.
const INTEGRATIONS_HEALTH_REFRESH_MS = 60_000;

// PHASE 5 — canonical placeholder for absent / null metrics. Never "0",
// never "Loading". A test pins this so future copy edits cannot
// regress it to a misleading value.
const HEALTH_METRIC_MISSING_PLACEHOLDER = "—";

function HealthSummary({ teamId }: { teamId: string }) {
  const expansionCopy = useExpansionCopy();
  const [snapshot, setSnapshot] =
    useState<IntegrationsHealthSnapshot | null>(null);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (!teamId) return;
    let cancelled = false;
    async function load() {
      try {
        const res: { health: IntegrationsHealthSnapshot } = await apiFetch(
          `/v1/integrations/health?teamId=${encodeURIComponent(teamId)}`,
          { method: "GET" },
        );
        if (cancelled) return;
        setSnapshot(res.health);
        setLoadError(null);
      } catch (err) {
        if (cancelled) return;
        // We deliberately keep the previous snapshot visible on a
        // refresh failure — flicker-free dashboard. A one-line muted
        // hint replaces the chrome until the next interval succeeds.
        const e = err as { message?: string };
        setLoadError(toSafeUserError(e, { message: "Could not refresh health metrics." }).message);
      } finally {
        if (!cancelled) setHasLoadedOnce(true);
      }
    }
    void load();
    const handle = window.setInterval(() => {
      void load();
    }, INTEGRATIONS_HEALTH_REFRESH_MS);
    return () => {
      cancelled = true;
      window.clearInterval(handle);
    };
  }, [teamId]);

  if (!hasLoadedOnce && snapshot === null) {
    return (
      <section style={cardStyle} data-testid="integrations-health-card">
        <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={sectionTitleStyle}>{expansionCopy.text("Health")}</h2>
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={mutedStyle}>{expansionCopy.text("Loading…")}</p>
      </section>
    );
  }

  if (snapshot === null) {
    // First fetch failed AND no prior snapshot is cached. Render a
    // friendly empty state with the error reason as a muted hint.
    return (
      <section style={cardStyle} data-testid="integrations-health-card">
        <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={sectionTitleStyle}>{expansionCopy.text("Health")}</h2>
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          style={mutedStyle}
          data-testid="integrations-health-empty-state"
        >{expansionCopy.text("No activity in this workspace yet.")}</p>
        {expansionCopy.text(loadError ? (
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            style={{ ...mutedStyle, marginTop: 8 }}
            data-testid="integrations-health-load-error"
          >{expansionCopy.text("Could not load the latest snapshot. Retrying in the background.")}</p>
        ) : null)}
      </section>
    );
  }

  const totalKeys = snapshot.activeApiKeys + snapshot.revokedApiKeys;
  const totalHooks = snapshot.activeWebhooks + snapshot.disabledWebhooks;
  const hasAnyActivity =
    totalKeys > 0 ||
    totalHooks > 0 ||
    snapshot.deliveriesLast24h > 0 ||
    snapshot.pendingOrRetryScheduledCount > 0 ||
    snapshot.lastSuccessfulDeliveryAt !== null ||
    snapshot.lastFailedDeliveryAt !== null;

  if (!hasAnyActivity) {
    return (
      <section style={cardStyle} data-testid="integrations-health-card">
        <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={sectionTitleStyle}>{expansionCopy.text("Health")}</h2>
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          style={mutedStyle}
          data-testid="integrations-health-empty-state"
        >{expansionCopy.text("No activity in this workspace yet.")}</p>
      </section>
    );
  }

  const successRateLabel = formatHealthRate(snapshot.successRateLast24h);
  const oldestPendingLabel = formatHealthInstant(
    snapshot.oldestPendingDeliveryAt,
  );
  const lastSuccessLabel = formatHealthInstant(
    snapshot.lastSuccessfulDeliveryAt,
  );
  const lastFailureLabel = formatHealthInstant(
    snapshot.lastFailedDeliveryAt,
  );
  const averageLatencyLabel = formatHealthLatencyMs(
    snapshot.averageLatencyMsLast24h,
  );

  return (
    <section data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} style={cardStyle} data-testid="integrations-health-card">
      <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={sectionTitleStyle}>{expansionCopy.text("Health")}</h2>
      <div style={summaryGridStyle}>
        <SummaryStat
          label={expansionCopy.text("API keys (active)")}
          value={String(snapshot.activeApiKeys)}
          testId="integrations-health-active-api-keys"
        />
        <SummaryStat
          label={expansionCopy.text("API keys (revoked)")}
          value={String(snapshot.revokedApiKeys)}
          testId="integrations-health-revoked-api-keys"
        />
        <SummaryStat
          label={expansionCopy.text("Keys used (last 24h)")}
          value={String(snapshot.keysUsedLast24h)}
          testId="integrations-health-keys-used-24h"
        />
        <SummaryStat
          label={expansionCopy.text("Webhooks (active)")}
          value={String(snapshot.activeWebhooks)}
          testId="integrations-health-active-webhooks"
        />
        <SummaryStat
          label={expansionCopy.text("Webhooks (disabled)")}
          value={String(snapshot.disabledWebhooks)}
          testId="integrations-health-disabled-webhooks"
        />
        <SummaryStat
          label={expansionCopy.text("Deliveries (last 24h)")}
          value={String(snapshot.deliveriesLast24h)}
          testId="integrations-health-deliveries-24h"
        />
        <SummaryStat
          label={expansionCopy.text("Success rate (last 24h)")}
          value={successRateLabel}
          tone={
            snapshot.successRateLast24h !== null &&
            snapshot.successRateLast24h < 0.9
              ? "warn"
              : "neutral"
          }
          testId="integrations-health-success-rate-24h"
        />
        <SummaryStat
          label={expansionCopy.text("Failed deliveries (last 24h)")}
          value={String(snapshot.failedDeliveriesLast24h)}
          tone={snapshot.failedDeliveriesLast24h > 0 ? "warn" : "neutral"}
          testId="integrations-health-failed-24h"
        />
        <SummaryStat
          label={expansionCopy.text("Endpoints currently failing")}
          value={String(snapshot.endpointsCurrentlyFailing)}
          tone={
            snapshot.endpointsCurrentlyFailing > 0 ? "warn" : "neutral"
          }
          testId="integrations-health-endpoints-failing"
        />
        <SummaryStat
          label={expansionCopy.text("Pending or retry-scheduled")}
          value={String(snapshot.pendingOrRetryScheduledCount)}
          testId="integrations-health-pending-or-retry"
        />
        <SummaryStat
          label={expansionCopy.text("Oldest pending delivery")}
          value={oldestPendingLabel}
          testId="integrations-health-oldest-pending"
        />
        <SummaryStat
          label={expansionCopy.text("Last successful delivery")}
          value={lastSuccessLabel}
          testId="integrations-health-last-success"
        />
        <SummaryStat
          label={expansionCopy.text("Last failed delivery")}
          value={lastFailureLabel}
          testId="integrations-health-last-failure"
        />
        <SummaryStat
          label={expansionCopy.text("Avg latency (24h)")}
          value={averageLatencyLabel}
          testId="integrations-health-avg-latency-24h"
        />
      </div>
      {expansionCopy.text(loadError ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          style={{ ...mutedStyle, marginTop: 8 }}
          data-testid="integrations-health-refresh-error"
        >{expansionCopy.text("Could not refresh the snapshot just now. Last good values shown — retrying in the background.")}</p>
      ) : null)}
    </section>
  );
}

// PHASE 5 — null-aware percentage formatter. Returns the canonical
// placeholder when the server signalled "no denominator yet", so the
// dashboard never displays a misleading "0%" rate.
function formatHealthRate(rate: number | null): string {
  if (rate === null) return HEALTH_METRIC_MISSING_PLACEHOLDER;
  const pct = Math.round(rate * 1000) / 10; // one decimal
  return `${pct}%`;
}

// PHASE 5 — null-aware ISO timestamp formatter. Returns the canonical
// placeholder when the server reported no row.
function formatHealthInstant(iso: string | null): string {
  if (iso === null) return HEALTH_METRIC_MISSING_PLACEHOLDER;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return HEALTH_METRIC_MISSING_PLACEHOLDER;
  return formatUserDateTime(new Date(t));
}

// PHASE closure — null-aware millisecond latency formatter. Returns
// the canonical placeholder when the server reported no measured
// duration in the window (no traffic, or every attempt failed before
// the outbound fetch). NEVER renders "0 ms" for a missing value — a
// real 0ms average would only appear if every receiver responded in
// under a millisecond, which the dispatcher's monotonic timer can
// distinguish from the no-data case.
function formatHealthLatencyMs(ms: number | null): string {
  if (ms === null) return HEALTH_METRIC_MISSING_PLACEHOLDER;
  if (!Number.isFinite(ms)) return HEALTH_METRIC_MISSING_PLACEHOLDER;
  return `${ms} ms`;
}

function SummaryStat({
  label,
  value,
  tone,
  testId,
}: {
  label: string;
  value: string;
  tone?: "neutral" | "warn";
  testId?: string;
}) {
  const expansionCopy = useExpansionCopy();
  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} style={summaryStatStyle} data-testid={testId}>
      <div
        style={{
          fontSize: 22,
          fontWeight: 700,
          // The product warning ink, not a literal amber - see `--tone-orange`.
          color: tone === "warn" ? "var(--orange-500, #EA580C)" : "#0f172a",
        }}
      >
        {value}
      </div>
      <div style={mutedStyle}>{label}</div>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Phase 10.5 — Signature verification + idempotency docs panel.
// Pure prose, no fetches. The signature pseudocode mirrors the
// canonical scheme implemented in webhooks.service.ts.
// -----------------------------------------------------------------------------

// PHASE 7 — canonical Node receiver verifier. Pinned by a copy-vs-doc
// regression test (services/api/test/phase7-integrations-ux-polish.test.ts)
// so the snippet on this page cannot drift from the documented
// header semantics (dual-signature parse + timingSafeEqual).
const NODE_VERIFIER_SNIPPET = `// Node.js (>=18) — minimal Proovra webhook receiver verifier.
// Compares each comma-separated signature entry in constant time so
// a malicious receiver cannot extract bytes by timing.
import crypto from "node:crypto";

const TIMESTAMP_TOLERANCE_MS = 5 * 60_000; // 5 minutes

export function verifyProovraWebhook({
  rawBody,         // Buffer or string — the EXACT bytes you received
  headers,         // req.headers
  rawSecret,       // your stored "pwhsec_v1_..." value
}) {
  const ts = headers["x-proovra-timestamp"];
  const sig = headers["x-proovra-signature"];
  if (typeof ts !== "string" || typeof sig !== "string") return false;
  // Replay protection — reject anything outside the tolerance window.
  const ageMs = Date.now() - Number.parseInt(ts, 10);
  if (!Number.isFinite(ageMs) || Math.abs(ageMs) > TIMESTAMP_TOLERANCE_MS) {
    return false;
  }
  // Canonical signing base: "<timestampMs>.<rawBody>".
  const body = typeof rawBody === "string" ? rawBody : rawBody.toString("utf8");
  const expected =
    "v1=" + crypto.createHmac("sha256", rawSecret).update(ts + "." + body).digest("hex");
  const expectedBuf = Buffer.from(expected, "utf8");
  // Multi-sig parse — during a rotation grace window the header is
  // "v1=<new>,v1=<old>". Accept the request if ANY entry matches.
  for (const entry of sig.split(",")) {
    const candidate = Buffer.from(entry.trim(), "utf8");
    if (
      candidate.length === expectedBuf.length &&
      crypto.timingSafeEqual(candidate, expectedBuf)
    ) {
      return true;
    }
  }
  return false;
}`;

function SignatureDocsPanel() {
  const expansionCopy = useExpansionCopy();
  const [open, setOpen] = useState(false);
  return (
    <section data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} style={cardStyle} data-testid="integrations-signature-docs-panel">
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={sectionTitleStyle}>{expansionCopy.text("How to verify webhooks")}</h2>
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          type="button"
          style={secondaryButtonStyle}
          onClick={() => setOpen((v) => !v)}
          data-testid="integrations-signature-docs-toggle"
          aria-expanded={open}
        >
          {expansionCopy.text(open ? "Hide" : "Show")}
        </button>
      </div>
      {expansionCopy.text(open ? (
        <div style={{ marginTop: 8 }}>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={mutedStyle}>{expansionCopy.text("Each outbound webhook delivery includes these headers:")}</p>
          <ul style={{ ...mutedStyle, paddingLeft: 20 }}>
            <li>
              <code>{expansionCopy.text("X-Proovra-Event")}</code>{expansionCopy.text(" — event type")}</li>
            <li>
              <code>{expansionCopy.text("X-Proovra-Event-Id")}</code>{expansionCopy.text(" — unique delivery id")}</li>
            <li>
              <code>{expansionCopy.text("X-Proovra-Timestamp")}</code>{expansionCopy.text(" — unix milliseconds")}</li>
            <li>
              <code>{expansionCopy.text("X-Proovra-Signature")}</code>{expansionCopy.text(" —")}{expansionCopy.text(" ")}
              <code>{expansionCopy.text("v1=<hex>")}</code>{expansionCopy.text(" in steady state, or")}{expansionCopy.text(" ")}
              <code>{expansionCopy.text("v1=<new>,v1=<old>")}</code>{expansionCopy.text(" during a rotation grace window.")}</li>
          </ul>

          <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={subHeadingStyle}>{expansionCopy.text("Verifier (Node.js)")}</h3>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={mutedStyle}>{expansionCopy.text("Conceptually: take")}{expansionCopy.text(" ")}
            <code>{expansionCopy.text(`const entries = signature_header.split(",")`)}</code>{expansionCopy.text(", compute the expected ")}<code>{expansionCopy.text("v1=<hex>")}</code>{expansionCopy.text(" for your stored raw secret, and accept the request if")}{expansionCopy.text(" ")}
            <code data-identifier>{expansionCopy.text("entries.some(...)")}</code>{expansionCopy.text(" matches in constant time. Below is a minimal reference implementation using")}{expansionCopy.text(" ")}
            <code>{expansionCopy.text("crypto.timingSafeEqual")}</code>{expansionCopy.text(" — it keeps working through a rotation grace window without any code changes because it iterates over every entry.")}</p>
          <pre
            style={codeBlockStyle}
            data-testid="integrations-signature-docs-node-verifier"
          >
            {NODE_VERIFIER_SNIPPET}
          </pre>

          <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={subHeadingStyle}>{expansionCopy.text("Idempotency")}</h3>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={mutedStyle}>{expansionCopy.text("The same event MAY be delivered more than once after a transient failure. Use ")}<code>{expansionCopy.text("X-Proovra-Event-Id")}</code>{expansionCopy.text(" as an idempotency key — if you have already processed an event id, ack with 2xx and discard the duplicate. Never trust a duplicate event id twice.")}</p>

          <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={subHeadingStyle}>{expansionCopy.text("Timestamp tolerance")}</h3>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={mutedStyle}>{expansionCopy.text("Reject deliveries whose ")}<code>{expansionCopy.text("X-Proovra-Timestamp")}</code>{expansionCopy.text(" is older than 5 minutes (or from the future by more than 1 minute) to prevent replay. The reference verifier above already enforces a 5-minute window in both directions.")}</p>

          <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={subHeadingStyle}>{expansionCopy.text("Retry behavior")}</h3>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={mutedStyle}>{expansionCopy.text("A 5xx response, a 408 or 429, or a network error marks the attempt as failed and schedules an exponential backoff retry. Any other 4xx response is final: the delivery fails at once and is not retried, because a wrong URL or a refused request does not correct itself. Fix the endpoint, then use")}{expansionCopy.text(" ")}
            <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Retry")}</strong>{expansionCopy.text(" on the row. After enough consecutive failures the dispatcher auto-disables the endpoint and surfaces it in the “Needs attention” page banner. Always return a 2xx response as soon as you have persisted the event id; deferred work belongs on your own queue.")}</p>

          <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={subHeadingStyle}>{expansionCopy.text("Delivery history")}</h3>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={mutedStyle}>{expansionCopy.text("Click ")}<strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Deliveries")}</strong>{expansionCopy.text(" on any endpoint to see the last 25 attempts: status, attempt count, response code, and (when present) the error message. Use")}{expansionCopy.text(" ")}
            <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Retry")}</strong>{expansionCopy.text(" on a FAILED row to force a fresh attempt without waiting for the scheduler.")}</p>

          <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={subHeadingStyle}>{expansionCopy.text("Test events")}</h3>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={mutedStyle}>
            <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Send test")}</strong>{expansionCopy.text(" dispatches a synthetic event (")}<code data-identifier>{expansionCopy.text("webhook.test")}</code>{expansionCopy.text(") through the same signing and retry path as production traffic. The deliveries panel tags the row so it is easy to recognise. Subscription filters are bypassed — the test always goes to the targeted endpoint as long as it is ACTIVE.")}</p>

          <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={subHeadingStyle}>{expansionCopy.text("Secret rotation")}</h3>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={mutedStyle}>
            <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Rotate secret")}</strong>{expansionCopy.text(" issues a new raw signing secret and keeps the previous secret signing alongside it for the grace window you pick (default 60 minutes, max 24 hours). During the window the")}{expansionCopy.text(" ")}
            <code>{expansionCopy.text("X-Proovra-Signature")}</code>{expansionCopy.text(" header carries two comma-separated entries (")}<code>{expansionCopy.text("v1=<new>,v1=<old>")}</code>{expansionCopy.text(") so receivers can roll the new value into production without dropping events. After the cutoff only the new secret signs. The new raw secret is shown ")}<strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("exactly once")}</strong>{expansionCopy.text(" ")}{expansionCopy.text("in the disclosure banner — store it in your own credential vault immediately.")}</p>
        </div>
      ) : (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={mutedStyle}>{expansionCopy.text("Verification scheme, multi-sig rotation grace window, idempotency, replay protection, retry/delivery history, test events, and a Node.js reference verifier.")}</p>
      ))}
    </section>
  );
}

// -----------------------------------------------------------------------------
// Disclosure banner — surfaces the one-time raw value.
// -----------------------------------------------------------------------------

function DisclosureBanner({
  disclosed,
  onClose,
}: {
  disclosed:
    | { kind: "api_key"; rawKey: string; name: string }
    | {
        kind: "api_key_rotated";
        rawKey: string;
        name: string;
        previousKeyPrefix: string;
        previousValidUntilUtc: string;
      }
    | { kind: "webhook"; rawSecret: string; url: string }
    | {
        kind: "webhook_rotated";
        rawSecret: string;
        url: string;
        previousSecretPrefix: string;
        previousSecretValidUntilUtc: string;
      };
  onClose: () => void;
}) {
  const expansionCopy = useExpansionCopy();
  const isWebhook =
    disclosed.kind === "webhook" || disclosed.kind === "webhook_rotated";
  const raw =
    disclosed.kind === "webhook" || disclosed.kind === "webhook_rotated"
      ? disclosed.rawSecret
      : disclosed.rawKey;
  const label = isWebhook ? "Webhook signing secret" : "API key";
  const context =
    disclosed.kind === "webhook" || disclosed.kind === "webhook_rotated"
      ? `for ${disclosed.url}`
      : `for "${disclosed.name}"`;
  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} style={disclosureBoxStyle} role="alert" data-testid="integrations-disclosure-banner">
      <div style={{ fontWeight: 600, marginBottom: 4 }}>{expansionCopy.text("Save this ")}{label}{expansionCopy.text(" now")}</div>
      <div style={mutedStyle}>
        {context}{expansionCopy.text(". This value is shown exactly once and cannot be recovered. Store it in your own credential vault.")}</div>
      <code style={codeBlockStyle}>{raw}</code>
      {expansionCopy.text(disclosed.kind === "api_key_rotated" ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          style={{
            ...mutedStyle,
            marginTop: 8,
            marginBottom: 0,
          }}
          data-testid="integrations-rotation-grace-hint"
        >{expansionCopy.text("The previous key (")}<code>{disclosed.previousKeyPrefix}{expansionCopy.text("…")}</code>{expansionCopy.text(") will keep working until")}{expansionCopy.text(" ")}
          <strong>
            {formatUserDateTime(disclosed.previousValidUntilUtc)}
          </strong>{expansionCopy.text(". After that moment only the new key above is accepted.")}</p>
      ) : null)}
      {expansionCopy.text(disclosed.kind === "webhook_rotated" ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          style={{
            ...mutedStyle,
            marginTop: 8,
            marginBottom: 0,
          }}
          data-testid="integrations-webhook-rotation-grace-hint"
        >{expansionCopy.text("Outbound events will be signed with")}{expansionCopy.text(" ")}
          <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("both")}</strong>{expansionCopy.text(" the new secret above AND the previous secret (")}<code>{disclosed.previousSecretPrefix}{expansionCopy.text("…")}</code>{expansionCopy.text(") until")}{expansionCopy.text(" ")}
          <strong>
            {formatUserDateTime(disclosed.previousSecretValidUntilUtc)}
          </strong>{expansionCopy.text(". The ")}<code>{expansionCopy.text("X-Proovra-Signature")}</code>{expansionCopy.text(" header carries a comma-separated list ")}<code>{expansionCopy.text("v1=<new>,v1=<old>")}</code>{expansionCopy.text(" ")}{expansionCopy.text("during the window so receivers can switch over without dropping events. After the cutoff only the new secret signs.")}</p>
      ) : null)}
      <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          type="button"
          style={primaryButtonStyle}
          onClick={() => {
            void navigator.clipboard.writeText(raw);
          }}
        >{expansionCopy.text("Copy")}</button>
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" style={secondaryButtonStyle} onClick={onClose}>{expansionCopy.text("I've stored it")}</button>
      </div>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Create dialogs
// -----------------------------------------------------------------------------

function CreateApiKeyDialog({
  onCancel,
  onCreate,
}: {
  onCancel: () => void;
  onCreate: (form: {
    name: string;
    description: string;
    scopes: string[];
  }) => void;
}) {
  const expansionCopy = useExpansionCopy();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [scopes, setScopes] = useState<string[]>([COMMON_SCOPES[0]]);

  function toggleScope(s: string) {
    setScopes((prev) =>
      prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s],
    );
  }

  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} style={modalBackdropStyle} role="dialog" aria-modal>
      <div style={modalStyle}>
        <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={sectionTitleStyle}>{expansionCopy.text("New API key")}</h3>
        <Field label={expansionCopy.text("Name")}>
          <input
            style={inputStyle}
            value={name}
            onChange={(e) => setName(e.target.value.slice(0, 180))}
            placeholder={expansionCopy.text("e.g. Production data sync")}
            autoFocus
          />
        </Field>
        <Field label={expansionCopy.text("Description (optional)")}>
          <textarea
            style={{ ...inputStyle, minHeight: 60 }}
            value={description}
            onChange={(e) => setDescription(e.target.value.slice(0, 2000))}
            placeholder={expansionCopy.text("What is this key for?")}
          />
        </Field>
        <Field label={expansionCopy.text("Scopes")}>
          <div>
            {expansionCopy.text(COMMON_SCOPES.map((s) => (
              <label
                key={s}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "4px 0",
                  fontSize: 14,
                }}
              >
                <input
                  type="checkbox"
                  checked={scopes.includes(s)}
                  onChange={() => toggleScope(s)}
                />
                <code>{s}</code>
              </label>
            )))}
          </div>
        </Field>
        <div
          style={{
            display: "flex",
            justifyContent: "flex-end",
            gap: 8,
            marginTop: 12,
          }}
        >
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" style={secondaryButtonStyle} onClick={onCancel}>{expansionCopy.text("Cancel")}</button>
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            type="button"
            style={primaryButtonStyle}
            disabled={name.trim().length === 0 || scopes.length === 0}
            onClick={() => onCreate({ name: name.trim(), description, scopes })}
          >{expansionCopy.text("Create")}</button>
        </div>
      </div>
    </div>
  );
}

function CreateWebhookDialog({
  onCancel,
  onCreate,
}: {
  onCancel: () => void;
  onCreate: (form: {
    url: string;
    description: string;
    eventTypes: string[];
  }) => void;
}) {
  const expansionCopy = useExpansionCopy();
  const [url, setUrl] = useState("");
  const [description, setDescription] = useState("");
  const [eventTypes, setEventTypes] = useState<string[]>([]);

  function toggleEvent(e: string) {
    setEventTypes((prev) =>
      prev.includes(e) ? prev.filter((x) => x !== e) : [...prev, e],
    );
  }

  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} style={modalBackdropStyle} role="dialog" aria-modal>
      <div style={{ ...modalStyle, maxWidth: 560 }}>
        <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={sectionTitleStyle}>{expansionCopy.text("New webhook")}</h3>
        <Field label={expansionCopy.text("URL (HTTPS only)")}>
          <input
            style={inputStyle}
            value={url}
            onChange={(e) => setUrl(e.target.value.slice(0, 2048))}
            placeholder={expansionCopy.text("https://example.com/proovra/webhook")}
            autoFocus
          />
        </Field>
        <Field label={expansionCopy.text("Description (optional)")}>
          <input
            style={inputStyle}
            value={description}
            onChange={(e) => setDescription(e.target.value.slice(0, 400))}
            placeholder={expansionCopy.text("What is this endpoint for?")}
          />
        </Field>
        <Field label={expansionCopy.text("Event types (leave all unchecked to subscribe to all)")}>
          <div style={{ maxHeight: 240, overflowY: "auto" }}>
            {expansionCopy.text(ALL_EVENT_TYPES.map((e) => (
              <label
                key={e}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "4px 0",
                  fontSize: 13,
                }}
              >
                <input
                  type="checkbox"
                  checked={eventTypes.includes(e)}
                  onChange={() => toggleEvent(e)}
                />
                <code>{e}</code>
              </label>
            )))}
          </div>
        </Field>
        <div
          style={{
            display: "flex",
            justifyContent: "flex-end",
            gap: 8,
            marginTop: 12,
          }}
        >
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" style={secondaryButtonStyle} onClick={onCancel}>{expansionCopy.text("Cancel")}</button>
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            type="button"
            style={primaryButtonStyle}
            disabled={!/^https:\/\//.test(url.trim())}
            onClick={() =>
              onCreate({ url: url.trim(), description, eventTypes })
            }
          >{expansionCopy.text("Create")}</button>
        </div>
      </div>
    </div>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  const expansionCopy = useExpansionCopy();
  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} style={{ marginBottom: 12 }}>
      <label style={labelStyle}>{label}</label>
      {children}
    </div>
  );
}

// -----------------------------------------------------------------------------
// PHASE 2 — API key list table.
//
// Renders the columns required by the operator runbook: name, prefix, status,
// scopes, created-by, createdAt, lastUsed, expiresAt, rotationRequired,
// ipAllowlist (when populated), and dual-active grace cutoff (when populated).
// The action buttons (Rotate / Expiry / Usage / Revoke) only render for
// non-REVOKED rows. Revoked rows surface the persisted reason inline so
// operators can see WHY the key was revoked without opening anything.
// -----------------------------------------------------------------------------

/**
 * F-15 / A2-11 — the plan's API key allowance (INTEGRATION_API_KEYS_MAX)
 * refused a NEW key: 429 `api_key_limit_reached` with `details.limit`.
 * It is an allowance, not a rate limit, so the 429 "try again later" bucket
 * was false. Plans whose Pricing says API access is "Not included" allow 0.
 * PRO-G1-14 / DEC-09 — at 0 the API also pauses keys already issued (refused,
 * not revoked) until access is included again; under a positive ceiling the
 * existing keys keep working. Null for any other error.
 */
function apiKeyLimitMessage(err: unknown): string | null {
  const e = (err && typeof err === "object" ? err : {}) as { code?: unknown; details?: { limit?: unknown } };
  if (typeof e.code !== "string" || e.code.toLowerCase() !== "api_key_limit_reached") return null;
  const limit = typeof e.details?.limit === "number" ? e.details.limit : null;
  if (limit === 0) {
    return "API keys are not included in this workspace's plan, so a new key cannot be created. Keys you already have are not revoked, but they are paused while API access is not included and work again once it is. Upgrade the plan on the Billing page to create or use keys.";
  }
  if (limit !== null) {
    return `This workspace already has the ${limit} active API key${limit === 1 ? "" : "s"} its plan includes. Revoke a key you no longer use, or upgrade the plan on the Billing page for more. Keys you already have keep working.`;
  }
  return toSafeUserError(err).message;
}

function ApiKeysTable({
  rows,
  teamId,
  onRevoke,
  onRotate,
  onExpiry,
  onUsage,
}: {
  rows: ApiKey[];
  teamId: string | null;
  onRevoke: (id: string) => void;
  onRotate: (id: string) => void;
  onExpiry: (id: string) => void;
  onUsage: (id: string) => void;
}) {
  const expansionCopy = useExpansionCopy();
  return (
    <ul data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} style={listStyle} data-testid="integrations-api-keys-list">
      {expansionCopy.text(rows.map((k) => {
        const expiry = k.expiresAtUtc ? new Date(k.expiresAtUtc) : null;
        const expiryExpired = expiry !== null && expiry.getTime() < Date.now();
        const grace = k.previousValidUntilUtc
          ? new Date(k.previousValidUntilUtc)
          : null;
        const graceActive = grace !== null && grace.getTime() > Date.now();
        return (
          <li
            key={k.id}
            style={{ ...rowStyle, flexDirection: "column", alignItems: "stretch" }}
            data-testid={`integrations-api-key-row-${k.id}`}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12,
                width: "100%",
              }}
            >
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 600 }}>
                {k.name}{expansionCopy.text(" ")}
                {expansionCopy.text(k.rotationRequired ? (
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={chipWarn} data-testid="api-key-rotation-required">{expansionCopy.text("rotation required")}</span>
                ) : null)}
              </div>
              <div style={mutedStyle}>
                <code>{k.keyPrefix}{expansionCopy.text("…")}</code>{expansionCopy.text(" ")}
                {expansionCopy.text(k.scopes.length > 0 ? (
                  <>{expansionCopy.text("· ")}<span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} title={expansionCopy.text(k.scopes.join(", "))}>
                      {k.scopes.length}{expansionCopy.text(" scope")}{expansionCopy.text(k.scopes.length === 1 ? "" : "s")}
                    </span>
                  </>
                ) : null)}{expansionCopy.text(" ")}{expansionCopy.text("· created ")}{formatUserDate(k.createdAt)}
                {expansionCopy.text(k.lastUsedAtUtc ? (
                  <>{expansionCopy.text(" · last used ")}{formatUserDateTime(k.lastUsedAtUtc)}</>
                ) : (
                  <>{expansionCopy.text(" · never used")}</>
                ))}
              </div>
              <div style={mutedStyle}>
                {expansionCopy.text(expiry ? (
                  <>{expansionCopy.text("expires ")}{formatUserDateTime(expiry)}
                    {expansionCopy.text(expiryExpired ? " (expired)" : "")}
                  </>
                ) : (
                  <>{expansionCopy.text("no expiry")}</>
                ))}
                {expansionCopy.text(k.ipAllowlist.length > 0 ? (
                  <>
                    {expansionCopy.text(" ")}{expansionCopy.text("· IP allowlist: ")}{k.ipAllowlist.length}{" "}{expansionCopy.plural("entry", k.ipAllowlist.length === 1)}
                  </>
                ) : null)}
              </div>
              {expansionCopy.text(graceActive && k.previousKeyPrefix ? (
                <div style={mutedStyle} data-testid="api-key-previous-grace">{expansionCopy.text("Previous key ")}<code>{k.previousKeyPrefix}{expansionCopy.text("…")}</code>{expansionCopy.text(" accepted until ")}{formatUserDateTime(grace)}{expansionCopy.text(".")}</div>
              ) : null)}
              {expansionCopy.text(k.status === "REVOKED" && k.revokedReason ? (
                <div style={mutedStyle} data-testid="api-key-revoked-reason">
                  {/* A2-10 — a key the SYSTEM ended (its creator was suspended or
                      left, the workspace or account closed) says so in words;
                      a reason a person typed is shown as written. */}
                  {expansionCopy.text(apiKeyRevocationNote(k.revokedReason) ?? `Revoked reason: ${k.revokedReason}`)}
                </div>
              ) : null)}
            </div>
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={statusBadgeStyle(k.status)}>{expansionCopy.text(deliveryStatusLabel(k.status))}</span>
            {expansionCopy.text(k.status === "ACTIVE" ? (
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                  type="button"
                  style={secondaryButtonStyle}
                  onClick={() => onUsage(k.id)}
                  data-testid={`api-key-usage-${k.id}`}
                >{expansionCopy.text("Usage")}</button>
                <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                  type="button"
                  style={secondaryButtonStyle}
                  onClick={() => onExpiry(k.id)}
                  data-testid={`api-key-expiry-${k.id}`}
                >{expansionCopy.text("Expiry")}</button>
                <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                  type="button"
                  style={secondaryButtonStyle}
                  onClick={() => onRotate(k.id)}
                  data-testid={`api-key-rotate-${k.id}`}
                >{expansionCopy.text("Rotate")}</button>
                <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                  type="button"
                  style={secondaryButtonStyle}
                  onClick={() => onRevoke(k.id)}
                  data-testid={`api-key-revoke-${k.id}`}
                >{expansionCopy.text("Revoke")}</button>
              </div>
            ) : (
              <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                type="button"
                style={secondaryButtonStyle}
                onClick={() => onUsage(k.id)}
                data-testid={`api-key-usage-${k.id}`}
              >{expansionCopy.text("Usage")}</button>
            ))}
            </div>
            {expansionCopy.text(teamId ? (
              <ApiKeyActivityPanel
                teamId={teamId}
                apiCredentialId={k.id}
              />
            ) : null)}
          </li>
        );
      }))}
    </ul>
  );
}

// -----------------------------------------------------------------------------
// PHASE 2 — Revoke dialog with required reason field.
//
// The reason is OPTIONAL on the wire (the API accepts null) but the dialog
// strongly encourages providing one — operators are reminded that the
// reason is persisted to the audit log and is visible in the revoked-state
// row inline.
// -----------------------------------------------------------------------------

function RevokeApiKeyDialog({
  credential,
  onCancel,
  onSubmit,
}: {
  credential: ApiKey | null;
  onCancel: () => void;
  onSubmit: (reason: string) => void;
}) {
  const expansionCopy = useExpansionCopy();
  const [reason, setReason] = useState("");
  if (!credential) return null;
  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      style={modalBackdropStyle}
      role="dialog"
      aria-modal
      data-testid="integrations-api-key-revoke-dialog"
    >
      <div style={modalStyle}>
        <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={sectionTitleStyle}>{expansionCopy.text("Revoke API key")}</h3>
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={mutedStyle}>{expansionCopy.text("Revoking ")}<strong>{credential.name}</strong>{expansionCopy.text(" (")}<code>{credential.keyPrefix}{expansionCopy.text("…")}</code>{expansionCopy.text(") stops it from authenticating immediately. This is permanent — issue a new key to replace it.")}</p>
        <Field label={expansionCopy.text("Reason (recorded in audit log)")}>
          <textarea
            style={{ ...inputStyle, minHeight: 60 }}
            value={reason}
            onChange={(e) => setReason(e.target.value.slice(0, 400))}
            placeholder={expansionCopy.text("e.g. Compromised in incident #1234")}
            autoFocus
            data-testid="integrations-api-key-revoke-reason"
          />
        </Field>
        <div
          style={{
            display: "flex",
            justifyContent: "flex-end",
            gap: 8,
            marginTop: 12,
          }}
        >
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" style={secondaryButtonStyle} onClick={onCancel}>{expansionCopy.text("Cancel")}</button>
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            type="button"
            style={dangerButtonStyle}
            onClick={() => onSubmit(reason)}
            data-testid="integrations-api-key-revoke-confirm"
          >{expansionCopy.text("Revoke key")}</button>
        </div>
      </div>
    </div>
  );
}

// -----------------------------------------------------------------------------
// PHASE 2 — Rotation dialog (true dual-active).
//
// The operator picks a grace window in minutes [1, 1440]. We pre-fill with
// 60 minutes (the server's default) and clamp the slider on the client.
// Confirming surfaces the new raw key via the disclosure banner ONCE.
// -----------------------------------------------------------------------------

const ROTATION_GRACE_PRESETS = [
  { label: "5 min", minutes: 5 },
  { label: "15 min", minutes: 15 },
  { label: "1 hour", minutes: 60 },
  { label: "6 hours", minutes: 360 },
  { label: "24 hours", minutes: 1440 },
] as const;

function RotateApiKeyDialog({
  credential,
  onCancel,
  onSubmit,
}: {
  credential: ApiKey | null;
  onCancel: () => void;
  onSubmit: (graceMinutes: number) => void;
}) {
  const expansionCopy = useExpansionCopy();
  const [graceMinutes, setGraceMinutes] = useState<number>(60);
  if (!credential) return null;
  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      style={modalBackdropStyle}
      role="dialog"
      aria-modal
      data-testid="integrations-api-key-rotate-dialog"
    >
      <div style={modalStyle}>
        <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={sectionTitleStyle}>{expansionCopy.text("Rotate API key")}</h3>
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={mutedStyle}>{expansionCopy.text("Generates a new raw key for ")}<strong>{credential.name}</strong>{expansionCopy.text(". The old key (")}<code>{credential.keyPrefix}{expansionCopy.text("…")}</code>{expansionCopy.text(") will keep working alongside the new one for the grace window below, then stop. The new key is shown exactly once after you confirm.")}</p>
        <Field label={expansionCopy.text("Grace window for the previous key")}>
          <div
            style={{ display: "flex", gap: 6, flexWrap: "wrap" }}
            role="group"
            aria-label={expansionCopy.text("Rotation grace window")}
          >
            {expansionCopy.text(ROTATION_GRACE_PRESETS.map((p) => (
              <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                key={p.minutes}
                type="button"
                style={
                  graceMinutes === p.minutes
                    ? primaryButtonStyle
                    : secondaryButtonStyle
                }
                onClick={() => setGraceMinutes(p.minutes)}
                data-testid={`integrations-rotate-grace-${p.minutes}`}
              >
                {expansionCopy.text(p.label)}
              </button>
            )))}
          </div>
          <input
            type="number"
            min={1}
            max={1440}
            value={graceMinutes}
            onChange={(e) => {
              const n = Math.max(
                1,
                Math.min(1440, Number.parseInt(e.target.value, 10) || 1),
              );
              setGraceMinutes(n);
            }}
            style={{ ...inputStyle, marginTop: 8 }}
            data-testid="integrations-rotate-grace-minutes"
          />
        </Field>
        <div
          style={{
            display: "flex",
            justifyContent: "flex-end",
            gap: 8,
            marginTop: 12,
          }}
        >
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" style={secondaryButtonStyle} onClick={onCancel}>{expansionCopy.text("Cancel")}</button>
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            type="button"
            style={primaryButtonStyle}
            onClick={() => onSubmit(graceMinutes)}
            data-testid="integrations-api-key-rotate-confirm"
          >{expansionCopy.text("Rotate key")}</button>
        </div>
      </div>
    </div>
  );
}

// -----------------------------------------------------------------------------
// PHASE 4 — Webhook rotation dialog (dual-signing).
//
// The operator picks a grace window in minutes [1, 1440] (default 60,
// the server's default). During the window every outbound delivery is
// signed with BOTH the new secret and the previous secret, and the
// `X-Proovra-Signature` header carries a comma-separated multi-sig
// `v1=<new>,v1=<old>`. After the cutoff the dispatcher reverts to
// single-sign with the new secret.
// -----------------------------------------------------------------------------

function RotateWebhookDialog({
  webhook,
  onCancel,
  onSubmit,
}: {
  webhook: Webhook | null;
  onCancel: () => void;
  onSubmit: (graceMinutes: number) => void;
}) {
  const expansionCopy = useExpansionCopy();
  const [graceMinutes, setGraceMinutes] = useState<number>(60);
  if (!webhook) return null;
  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      style={modalBackdropStyle}
      role="dialog"
      aria-modal
      data-testid="integrations-webhook-rotate-dialog"
    >
      <div style={modalStyle}>
        <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={sectionTitleStyle}>{expansionCopy.text("Rotate webhook signing secret")}</h3>
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={mutedStyle}>{expansionCopy.text("Generates a new raw signing secret for")}{expansionCopy.text(" ")}
          <strong style={{ wordBreak: "break-all" }}>{webhook.url}</strong>{expansionCopy.text(". During the grace window below, outbound events will be signed with ")}<strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("both")}</strong>{expansionCopy.text(" the new secret and the previous secret (")}<code>{webhook.secretPrefix}{expansionCopy.text("…")}</code>{expansionCopy.text(") so receivers can roll the new value into production without dropping events. The new raw secret is shown exactly once after you confirm.")}</p>
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          style={{
            ...mutedStyle,
            backgroundColor: "#ecfeff",
            border: "1px solid #a5f3fc",
            borderRadius: 6,
            padding: 8,
          }}
        >{expansionCopy.text("The ")}<code>{expansionCopy.text("X-Proovra-Signature")}</code>{expansionCopy.text(" header will carry a comma-separated list")}{expansionCopy.text(" ")}
          <code>{expansionCopy.text("v1=<new>,v1=<old>")}</code>{expansionCopy.text(" while the window is open. Update your verifier to accept either entry before the cutoff. After the cutoff only the new secret signs.")}</p>
        <Field label={expansionCopy.text("Grace window (both signatures will be emitted)")}>
          <div
            style={{ display: "flex", gap: 6, flexWrap: "wrap" }}
            role="group"
            aria-label={expansionCopy.text("Rotation grace window")}
          >
            {expansionCopy.text(ROTATION_GRACE_PRESETS.map((p) => (
              <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                key={p.minutes}
                type="button"
                style={
                  graceMinutes === p.minutes
                    ? primaryButtonStyle
                    : secondaryButtonStyle
                }
                onClick={() => setGraceMinutes(p.minutes)}
                data-testid={`integrations-webhook-rotate-grace-${p.minutes}`}
              >
                {expansionCopy.text(p.label)}
              </button>
            )))}
          </div>
          <input
            type="number"
            min={1}
            max={1440}
            value={graceMinutes}
            onChange={(e) => {
              const n = Math.max(
                1,
                Math.min(1440, Number.parseInt(e.target.value, 10) || 1),
              );
              setGraceMinutes(n);
            }}
            style={{ ...inputStyle, marginTop: 8 }}
            data-testid="integrations-webhook-rotate-grace-minutes"
          />
        </Field>
        <div
          style={{
            display: "flex",
            justifyContent: "flex-end",
            gap: 8,
            marginTop: 12,
          }}
        >
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" style={secondaryButtonStyle} onClick={onCancel}>{expansionCopy.text("Cancel")}</button>
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            type="button"
            style={primaryButtonStyle}
            onClick={() => onSubmit(graceMinutes)}
            data-testid="integrations-webhook-rotate-confirm"
          >{expansionCopy.text("Rotate secret")}</button>
        </div>
      </div>
    </div>
  );
}

// -----------------------------------------------------------------------------
// PHASE 2 — Expiry management dialog.
//
// Operator can SET a future expiry (ISO datetime) or CLEAR it. The server
// emits an integration.api_key.expiry_changed audit event whichever branch
// runs. Past-dated expiries are accepted (operators sometimes want a key
// to expire immediately as a soft revoke) but the dialog highlights when
// the chosen value is already in the past.
// -----------------------------------------------------------------------------

function ApiKeyExpiryDialog({
  credential,
  onCancel,
  onSubmit,
}: {
  credential: ApiKey | null;
  onCancel: () => void;
  onSubmit: (expiresAtUtc: string | null) => void;
}) {
  const expansionCopy = useExpansionCopy();
  const [value, setValue] = useState<string>(() => {
    if (!credential?.expiresAtUtc) return "";
    // Convert ISO to value compatible with <input type="datetime-local">
    const d = new Date(credential.expiresAtUtc);
    if (Number.isNaN(d.getTime())) return "";
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  });
  if (!credential) return null;
  const parsed = value ? new Date(value) : null;
  const parsedInPast =
    parsed !== null &&
    !Number.isNaN(parsed.getTime()) &&
    parsed.getTime() < Date.now();
  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      style={modalBackdropStyle}
      role="dialog"
      aria-modal
      data-testid="integrations-api-key-expiry-dialog"
    >
      <div style={modalStyle}>
        <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={sectionTitleStyle}>{expansionCopy.text("Manage expiry")}</h3>
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={mutedStyle}>{expansionCopy.text("When set, ")}<strong>{credential.name}</strong>{expansionCopy.text(" auto-rejects every authentication attempt after the chosen moment. Clear it to remove the cap.")}</p>
        <Field label={expansionCopy.text("Expiry (local time)")}>
          <input
            type="datetime-local"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            style={inputStyle}
            data-testid="integrations-api-key-expiry-input"
          />
        </Field>
        {expansionCopy.text(parsedInPast ? (
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ ...mutedStyle, color: "var(--orange-500, #EA580C)" }}>{expansionCopy.text("That moment is in the past — the credential will reject every call as soon as you save.")}</p>
        ) : null)}
        <div
          style={{
            display: "flex",
            justifyContent: "flex-end",
            gap: 8,
            marginTop: 12,
            flexWrap: "wrap",
          }}
        >
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" style={secondaryButtonStyle} onClick={onCancel}>{expansionCopy.text("Cancel")}</button>
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            type="button"
            style={secondaryButtonStyle}
            onClick={() => onSubmit(null)}
            data-testid="integrations-api-key-expiry-clear"
          >{expansionCopy.text("Clear expiry")}</button>
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            type="button"
            style={primaryButtonStyle}
            disabled={value.trim().length === 0}
            onClick={() => {
              if (!parsed || Number.isNaN(parsed.getTime())) return;
              onSubmit(parsed.toISOString());
            }}
            data-testid="integrations-api-key-expiry-save"
          >{expansionCopy.text("Save")}</button>
        </div>
      </div>
    </div>
  );
}

// -----------------------------------------------------------------------------
// PHASE 2 — Usage details dialog.
//
// Consumes GET /v1/integrations/api-keys/:id/usage. Shows the recent
// per-call audit trail: route + method + action + statusCode + success +
// failure reason + request id. Renders a clean placeholder if there are no
// rows; never surfaces raw JSON. On fetch failure the dialog shows an
// operator-readable message — the parent passes the message through
// directly, no raw error blob.
// -----------------------------------------------------------------------------

function ApiKeyUsageDialog({
  credential,
  rows,
  error,
  onClose,
}: {
  credential: ApiKey | null;
  rows: ApiKeyUsageRow[] | null;
  error: string | null;
  onClose: () => void;
}) {
  const expansionCopy = useExpansionCopy();
  if (!credential) return null;
  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      style={modalBackdropStyle}
      role="dialog"
      aria-modal
      data-testid="integrations-api-key-usage-dialog"
    >
      <div style={{ ...modalStyle, maxWidth: 640 }}>
        <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={sectionTitleStyle}>{expansionCopy.text("Usage — ")}{credential.name}</h3>
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={mutedStyle}>{expansionCopy.text("Recent calls authenticated by this credential. Limited to the last 50 events.")}</p>
        {expansionCopy.text(error ? (
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ ...mutedStyle, color: "#7f1d1d" }}>{expansionCopy.text(error)}</p>
        ) : rows === null ? (
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={mutedStyle}>{expansionCopy.text("Loading usage…")}</p>
        ) : rows.length === 0 ? (
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={mutedStyle} data-testid="integrations-api-key-usage-empty">{expansionCopy.text("No recorded calls yet. The first authenticated request will appear here.")}</p>
        ) : (
          <ul
            style={{ ...listStyle, maxHeight: 320, overflowY: "auto" }}
            data-testid="integrations-api-key-usage-list"
          >
            {expansionCopy.text(rows.map((u) => (
              <li
                key={u.id}
                style={{ padding: "8px 0", borderBottom: "1px solid #e2e8f0" }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    gap: 8,
                  }}
                >
                  <div
                    style={{ fontWeight: 600, fontSize: 13, minWidth: 0 }}
                  >
                    <code>{u.method}</code> <code>{u.routePath}</code>
                  </div>
                  <div style={{ fontSize: 12 }}>
                    <span style={u.success ? chipOk : chipDanger}>
                      {u.statusCode}
                    </span>
                  </div>
                </div>
                <div style={mutedStyle}>
                  {expansionCopy.text(identifierLabel(u.action))}
                  {expansionCopy.text(u.failureReason ? <>{expansionCopy.text(" · reason: ")}{u.failureReason}</> : null)}{expansionCopy.text(" ")}{expansionCopy.text("· ")}{formatUserDateTime(u.createdAt)}
                </div>
              </li>
            )))}
          </ul>
        ))}
        <div
          style={{
            display: "flex",
            justifyContent: "flex-end",
            gap: 8,
            marginTop: 12,
          }}
        >
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" style={primaryButtonStyle} onClick={onClose}>{expansionCopy.text("Close")}</button>
        </div>
      </div>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Phase 3 — Webhook deliveries panel
//
// Renders the last 25 deliveries for a single endpoint with a Retry
// button on FAILED / RETRY_SCHEDULED rows and a Send-test-event
// button at the top for ACTIVE endpoints. Columns:
//
//   createdAt · eventType · eventId (truncated) · status ·
//   attempts · responseStatus · nextAttempt · errorMessage (truncated)
//
// We DO NOT render the payload — it is workspace-scoped and the
// server projection already drops it. The `errorMessage` and
// `responseBodyPreview` are bounded by the server projection.
// -----------------------------------------------------------------------------

/** A stored status or event identifier, as operator words. */
function deliveryStatusLabel(value: string): string {
  if (value === "RETRY_SCHEDULED") return "Retry scheduled";
  return identifierLabel(value);
}

function WebhookDeliveriesPanel({
  endpointId,
  deliveries,
  loading,
  error,
  retryingDeliveryId,
  onRefresh,
  onRetry,
  onSendTest,
  sendingTest,
  cancellingDeliveryId = null,
  onCancelRetry,
  actionMessage = null,
}: {
  endpointId: string;
  deliveries: WebhookDelivery[] | undefined;
  loading: boolean;
  error: string | null;
  retryingDeliveryId: string | null;
  onRefresh: () => void;
  onRetry: (deliveryId: string) => void;
  onSendTest: (() => void) | null;
  sendingTest: boolean;
  /** BATCH J — the delivery whose scheduled retry is being cancelled. */
  cancellingDeliveryId?: string | null;
  onCancelRetry?: (delivery: WebhookDelivery) => void;
  /** BATCH J — the outcome of the last delivery action on this endpoint. */
  actionMessage?: { tone: "status" | "alert"; text: string } | null;
}) {
  const expansionCopy = useExpansionCopy();
  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      style={{
        marginTop: 10,
        padding: 12,
        background: "#f8fafc",
        border: "1px solid #e2e8f0",
        borderRadius: 8,
      }}
      data-testid={`integrations-webhook-deliveries-panel-${endpointId}`}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: 8,
        }}
      >
        <div style={{ fontWeight: 600, fontSize: 13 }}>{expansionCopy.text("Recent deliveries (last 25)")}</div>
        <div style={{ display: "flex", gap: 8 }}>
          {expansionCopy.text(onSendTest ? (
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              style={secondaryButtonStyle}
              onClick={onSendTest}
              disabled={sendingTest}
              data-testid={`integrations-webhook-deliveries-panel-test-${endpointId}`}
            >
              {expansionCopy.text(sendingTest ? "Sending…" : "Send test event")}
            </button>
          ) : null)}
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            type="button"
            style={secondaryButtonStyle}
            onClick={onRefresh}
            disabled={loading}
            data-testid={`integrations-webhook-deliveries-panel-refresh-${endpointId}`}
          >
            {expansionCopy.text(loading ? "Loading…" : "Refresh")}
          </button>
        </div>
      </div>
      {expansionCopy.text(actionMessage ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          role={actionMessage.tone}
          style={{ ...mutedStyle, margin: "0 0 8px" }}
          data-testid={`integrations-webhook-delivery-action-${endpointId}`}
        >
          {expansionCopy.text(actionMessage.text)}
        </p>
      ) : null)}
      {expansionCopy.text(error ? (
        <div
          role="alert"
          style={{
            ...mutedStyle,
            color: "#7f1d1d",
            padding: "6px 0",
          }}
          data-testid={`integrations-webhook-deliveries-error-${endpointId}`}
        >
          {expansionCopy.text(error)}
        </div>
      ) : loading && !deliveries ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={mutedStyle}>{expansionCopy.text("Loading deliveries…")}</p>
      ) : !deliveries || deliveries.length === 0 ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          style={mutedStyle}
          data-testid={`integrations-webhook-deliveries-empty-${endpointId}`}
        >{expansionCopy.text("No deliveries yet. Send a test event to validate this endpoint.")}</p>
      ) : (
        <ul style={{ ...listStyle, maxHeight: 360, overflowY: "auto" }}>
          {expansionCopy.text(deliveries.map((d) => {
            const isRetryable =
              d.status === "FAILED" || d.status === "RETRY_SCHEDULED";
            const isInflight = retryingDeliveryId === d.id;
            const isTest = d.eventType === WEBHOOK_TEST_EVENT_TYPE;
            return (
              <li
                key={d.id}
                style={{
                  padding: "8px 0",
                  borderBottom: "1px solid #e2e8f0",
                }}
                data-testid={`integrations-webhook-delivery-row-${d.id}`}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 8,
                  }}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        flexWrap: "wrap",
                      }}
                    >
                      <code
                        style={{
                          fontSize: 12,
                          background: "#e2e8f0",
                          padding: "1px 6px",
                          borderRadius: 4,
                        }}
                      >
                        {expansionCopy.text(deliveryStatusLabel(d.eventType))}
                      </code>
                      {expansionCopy.text(isTest ? (
                        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                          style={chipWarn}
                          data-testid={`integrations-webhook-delivery-test-chip-${d.id}`}
                        >{expansionCopy.text("test")}</span>
                      ) : null)}
                      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                        style={
                          d.status === "SENT"
                            ? chipOk
                            : d.status === "FAILED"
                              ? chipDanger
                              : chipWarn
                        }
                      >
                        {expansionCopy.text(deliveryStatusLabel(d.status))}
                      </span>
                      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={mutedStyle}>{expansionCopy.text("attempts: ")}{d.attemptCount}
                      </span>
                      {expansionCopy.text(typeof d.responseStatus === "number" ? (
                        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={mutedStyle}>{expansionCopy.text("HTTP ")}{d.responseStatus}
                        </span>
                      ) : null)}
                    </div>
                    <div style={mutedStyle}>
                      {formatUserDateTime(d.createdAt)}{expansionCopy.text(" · event")}{expansionCopy.text(" ")}
                      <code>{expansionCopy.text(d.eventId.slice(0, 8))}{expansionCopy.text("…")}</code>
                      {expansionCopy.text(d.nextAttemptAtUtc ? (
                        <>
                          {expansionCopy.text(" ")}{expansionCopy.text("· next attempt")}{expansionCopy.text(" ")}
                          {formatUserDateTime(d.nextAttemptAtUtc)}
                        </>
                      ) : null)}
                    </div>
                    {expansionCopy.text(d.errorMessage ? (
                      <div
                        style={{
                          ...mutedStyle,
                          color: "#7f1d1d",
                          marginTop: 4,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                        title={d.errorMessage}
                        data-testid={`integrations-webhook-delivery-error-${d.id}`}
                      >
                        {expansionCopy.text(d.errorMessage.length > 200
                          ? `${d.errorMessage.slice(0, 200)}…`
                          : d.errorMessage)}
                      </div>
                    ) : null)}
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6, justifyContent: "flex-end" }}>
                  {expansionCopy.text(isRetryable ? (
                    <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                      type="button"
                      style={secondaryButtonStyle}
                      onClick={() => onRetry(d.id)}
                      disabled={isInflight}
                      data-testid={`integrations-webhook-delivery-retry-${d.id}`}
                    >
                      {expansionCopy.text(isInflight ? "Retrying…" : "Retry")}
                    </button>
                  ) : null)}
                  {expansionCopy.text(d.status === "RETRY_SCHEDULED" && onCancelRetry ? (
                    <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                      size="sm"
                      loading={cancellingDeliveryId === d.id}
                      disabled={cancellingDeliveryId !== null || isInflight}
                      disabledReason={
                        isInflight
                          ? "A retry of this delivery is in progress."
                          : cancellingDeliveryId !== null && cancellingDeliveryId !== d.id
                            ? "Another scheduled retry is being cancelled."
                            : undefined
                      }
                      aria-label={expansionCopy.text(`Cancel scheduled retry of ${deliveryStatusLabel(d.eventType)} delivery`)}
                      onClick={() => onCancelRetry(d)}
                      data-testid={`integrations-webhook-delivery-cancel-${d.id}`}
                    >
                      {expansionCopy.text(cancellingDeliveryId === d.id ? "Cancelling…" : "Cancel retry")}
                    </Button>
                  ) : null)}
                  </div>
                </div>
              </li>
            );
          }))}
        </ul>
      ))}
    </div>
  );
}

// -----------------------------------------------------------------------------
// PHASE 3 — ApiKeyActivityPanel.
//
// Small, lazy-loaded "Activity" disclosure rendered inside each API key row.
// Default state is COLLAPSED — no fetch happens until the operator clicks
// the button. The first expand triggers exactly one GET against the canonical
// TeamActivity feed scoped to this api_credential (Phase 2 added the filter
// params: targetType, targetId, limit). Subsequent expands reuse the cached
// rows; a future explicit refresh button can re-call `load()`.
//
// SAFETY: we render only the safe enriched fields the server projection
// already returns (id, eventType, actor, createdAt, plus a narrowly-bounded
// `revokedReason` plucked off metadata when present). If a server response
// somehow contains a forbidden field name (keyHash, secretCiphertext, etc.),
// we DROP it silently — we never render the raw value, never log it, and
// never pass it down the React tree. A fetch failure surfaces a styled
// inline notice; it does NOT propagate and never blocks the rest of the
// Integrations page.
// -----------------------------------------------------------------------------

type ApiKeyActivityRow = {
  id: string;
  eventType: string;
  actor: { id: string; email: string | null; displayName: string | null } | null;
  createdAt: string;
  // Narrowly-bounded reason string. Only populated when metadata.revokedReason
  // is a plain string under a safe length cap.
  reason: string | null;
};

// Forbidden field-name allowlist. If a metadata object somehow contains any
// of these names, we strip them silently and never let the value reach the
// rendered tree. Matched case-insensitively so a future server typo cannot
// accidentally smuggle a secret through.
const FORBIDDEN_METADATA_FIELDS = [
  "keyhash",
  "previouskeyhash",
  "secretciphertext",
  "previoussecretciphertext",
  "rawkey",
  "rawsecret",
  "authorization",
] as const;

// Phase 3 — human labels for the API-key event-type vocabulary. Unknown
// event types fall through and render their raw eventType (which is
// already a safe enum-shaped string on the server).
const API_KEY_EVENT_LABELS: Record<string, string> = {
  "integration.api_key.created": "Created",
  "integration.api_key.rotated": "Rotated",
  "integration.api_key.revoked": "Revoked",
  "integration.api_key.expiry_changed": "Expiry updated",
  "integration.api_key.scope_changed": "Scopes updated",
  "integration.api_key.failed_scope_check": "Scope denied",
};

function projectActivityRow(raw: unknown): ApiKeyActivityRow | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === "string" ? r.id : null;
  const eventType = typeof r.eventType === "string" ? r.eventType : null;
  const createdAt = typeof r.createdAt === "string" ? r.createdAt : null;
  if (!id || !eventType || !createdAt) return null;

  let actor: ApiKeyActivityRow["actor"] = null;
  if (r.actor && typeof r.actor === "object") {
    const a = r.actor as Record<string, unknown>;
    if (typeof a.id === "string") {
      actor = {
        id: a.id,
        email: typeof a.email === "string" ? a.email : null,
        displayName: typeof a.displayName === "string" ? a.displayName : null,
      };
    }
  }

  // Drop forbidden field names silently, then pull only `revokedReason` when
  // it is a plain bounded string. Everything else in metadata is ignored at
  // render-time so a future server addition cannot accidentally surface.
  let reason: string | null = null;
  if (r.metadata && typeof r.metadata === "object") {
    const md = r.metadata as Record<string, unknown>;
    const safeMd: Record<string, unknown> = {};
    for (const k of Object.keys(md)) {
      if (FORBIDDEN_METADATA_FIELDS.includes(k.toLowerCase() as never)) continue;
      safeMd[k] = md[k];
    }
    if (typeof safeMd.revokedReason === "string" && safeMd.revokedReason.length <= 400) {
      reason = safeMd.revokedReason;
    }
  }

  return { id, eventType, actor, createdAt, reason };
}

function ApiKeyActivityPanel({
  teamId,
  apiCredentialId,
}: {
  teamId: string;
  apiCredentialId: string;
}) {
  const expansionCopy = useExpansionCopy();
  const [expanded, setExpanded] = useState(false);
  const [rows, setRows] = useState<ApiKeyActivityRow[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load(signal: AbortSignal) {
    setLoading(true);
    setError(null);
    try {
      const res: { activities: unknown[] } = await apiFetch(
        `/v1/teams/${encodeURIComponent(teamId)}/activity?targetType=api_credential&targetId=${encodeURIComponent(apiCredentialId)}&limit=10`,
        { method: "GET", signal },
      );
      if (signal.aborted) return;
      const projected = Array.isArray(res?.activities)
        ? res.activities
            .map((a) => projectActivityRow(a))
            .filter((a): a is ApiKeyActivityRow => a !== null)
        : [];
      setRows(projected);
    } catch (_err) {
      if (signal.aborted) return;
      // Literal copy per phase spec — never include the raw error so a
      // failed fetch cannot leak server-side details to the operator and
      // never blocks the rest of the card from rendering.
      setError(
        "Activity could not be loaded. The integration itself is still usable.",
      );
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }

  function onToggle() {
    if (expanded) {
      setExpanded(false);
      return;
    }
    setExpanded(true);
    // Lazy-load: only fetch the first time, or on retry after an error.
    if (rows === null || error !== null) {
      const controller = new AbortController();
      void load(controller.signal);
    }
  }

  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      style={{ marginTop: 8 }}
      data-testid={`integrations-api-key-activity-${apiCredentialId}`}
    >
      <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
        type="button"
        style={secondaryButtonStyle}
        onClick={onToggle}
        aria-expanded={expanded}
        data-testid={`integrations-api-key-activity-toggle-${apiCredentialId}`}
      >
        {expansionCopy.text(expanded ? "Hide activity" : "Activity")}
      </button>
      {expanded ? (
        <div
          style={{
            marginTop: 8,
            padding: 10,
            background: "#f8fafc",
            border: "1px solid #e2e8f0",
            borderRadius: 8,
          }}
          data-testid={`integrations-api-key-activity-panel-${apiCredentialId}`}
        >
          {loading ? (
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              style={mutedStyle}
              data-testid={`integrations-api-key-activity-loading-${apiCredentialId}`}
            >{expansionCopy.text("Loading activity…")}</p>
          ) : error ? (
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              style={{ ...mutedStyle, color: "#7f1d1d" }}
              data-testid={`integrations-api-key-activity-error-${apiCredentialId}`}
            >
              {expansionCopy.text(error)}
            </p>
          ) : rows === null || rows.length === 0 ? (
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              style={mutedStyle}
              data-testid={`integrations-api-key-activity-empty-${apiCredentialId}`}
            >{expansionCopy.text("Activity will appear here after this key is created, rotated, used, or revoked.")}</p>
          ) : (
            <ul style={listStyle}>
              {rows.slice(0, 10).map((r) => {
                const label = API_KEY_EVENT_LABELS[r.eventType] ?? r.eventType;
                const actorLabel =
                  r.actor?.displayName ?? r.actor?.email ?? "system";
                return (
                  <li
                    key={r.id}
                    style={{
                      padding: "6px 0",
                      borderBottom: "1px solid #e2e8f0",
                    }}
                    data-testid={`integrations-api-key-activity-row-${r.id}`}
                  >
                    <div style={{ fontSize: 13, color: "#0f172a" }}>
                      <strong>{label}</strong>{expansionCopy.text(" by ")}{actorLabel}
                    </div>
                    <div style={mutedStyle}>
                      {formatUserDateTime(r.createdAt)}
                    </div>
                    {expansionCopy.text(r.reason ? (
                      <div
                        style={mutedStyle}
                        data-testid={`integrations-api-key-activity-reason-${r.id}`}
                      >{expansionCopy.text("Reason: ")}{r.reason}
                      </div>
                    ) : null)}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}

// -----------------------------------------------------------------------------
// PHASE 4 (UI) — WebhookRotationAndActivityPanel.
//
// Same lazy-load / sanitizer posture as ApiKeyActivityPanel above, scoped
// to a single webhook endpoint. Reuses the canonical Phase-2 filter route
// (targetType=webhook_endpoint, targetId=<endpointId>) — does NOT introduce
// a duplicate feed.
//
// SAFETY — secret-rotation rows specifically:
//   - The server's `integration.webhook.secret_rotated` metadata exposes
//     `previousSecretPrefix` (safe; already rendered elsewhere on the row)
//     and `previousSecretValidUntilUtc` (a cutoff timestamp). It NEVER
//     exposes the ciphertext, and we drop forbidden names defensively in
//     case a future server change attempts to leak one.
//   - The previous secret prefix is operator-visible by spec because it's
//     already shown on the row's "previous secret still signing until …"
//     hint. We surface it inline on the rotation row so the operator can
//     correlate the rotation event with the grace banner above.
// -----------------------------------------------------------------------------

type WebhookActivityRow = {
  id: string;
  eventType: string;
  actor: { id: string; email: string | null; displayName: string | null } | null;
  createdAt: string;
  previousSecretPrefix: string | null;
  previousSecretValidUntilUtc: string | null;
};

// Forbidden field-name allowlist for webhook activity metadata. The
// existing server projections never expose any of these, but we strip
// them defensively so a future server typo cannot leak a secret.
const WEBHOOK_FORBIDDEN_METADATA_FIELDS = [
  "secret",
  "rawsecret",
  "secretciphertext",
  "previoussecret",
  "previoussecretciphertext",
  "rawkey",
  "authorization",
] as const;

// Human labels for the webhook event-type vocabulary. Unknown event
// types fall through to the verbatim eventType (already enum-shaped on
// the server). Per the phase spec, `auto_disabled` is omitted because no
// server emitter exists for it today.
const WEBHOOK_EVENT_LABELS: Record<string, string> = {
  "integration.webhook.created": "Created",
  "integration.webhook.test_sent": "Test event sent",
  "integration.webhook.delivery_retried": "Delivery retried",
  "integration.webhook.delivery_cancelled": "Scheduled retry cancelled",
  "integration.webhook.secret_rotated": "Secret rotated",
  "integration.webhook.disabled": "Disabled",
  "integration.webhook.enabled": "Enabled",
};

function projectWebhookActivityRow(raw: unknown): WebhookActivityRow | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === "string" ? r.id : null;
  const eventType = typeof r.eventType === "string" ? r.eventType : null;
  const createdAt = typeof r.createdAt === "string" ? r.createdAt : null;
  if (!id || !eventType || !createdAt) return null;

  let actor: WebhookActivityRow["actor"] = null;
  if (r.actor && typeof r.actor === "object") {
    const a = r.actor as Record<string, unknown>;
    if (typeof a.id === "string") {
      actor = {
        id: a.id,
        email: typeof a.email === "string" ? a.email : null,
        displayName: typeof a.displayName === "string" ? a.displayName : null,
      };
    }
  }

  // Drop forbidden field names silently, then pull only the two safe
  // rotation-specific fields. Everything else in metadata is ignored at
  // render-time so a future server addition cannot accidentally surface.
  let previousSecretPrefix: string | null = null;
  let previousSecretValidUntilUtc: string | null = null;
  if (r.metadata && typeof r.metadata === "object") {
    const md = r.metadata as Record<string, unknown>;
    const safeMd: Record<string, unknown> = {};
    for (const k of Object.keys(md)) {
      if (
        WEBHOOK_FORBIDDEN_METADATA_FIELDS.includes(k.toLowerCase() as never)
      ) {
        continue;
      }
      safeMd[k] = md[k];
    }
    if (
      typeof safeMd.previousSecretPrefix === "string" &&
      safeMd.previousSecretPrefix.length <= 32
    ) {
      previousSecretPrefix = safeMd.previousSecretPrefix;
    }
    if (
      typeof safeMd.previousSecretValidUntilUtc === "string" &&
      safeMd.previousSecretValidUntilUtc.length <= 64
    ) {
      previousSecretValidUntilUtc = safeMd.previousSecretValidUntilUtc;
    }
  }

  return {
    id,
    eventType,
    actor,
    createdAt,
    previousSecretPrefix,
    previousSecretValidUntilUtc,
  };
}

function WebhookRotationAndActivityPanel({
  teamId,
  webhookEndpointId,
}: {
  teamId: string;
  webhookEndpointId: string;
}) {
  const expansionCopy = useExpansionCopy();
  const [expanded, setExpanded] = useState(false);
  const [rows, setRows] = useState<WebhookActivityRow[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load(signal: AbortSignal) {
    setLoading(true);
    setError(null);
    try {
      const res: { activities: unknown[] } = await apiFetch(
        `/v1/teams/${encodeURIComponent(teamId)}/activity?targetType=webhook_endpoint&targetId=${encodeURIComponent(webhookEndpointId)}&limit=10`,
        { method: "GET", signal },
      );
      if (signal.aborted) return;
      const projected = Array.isArray(res?.activities)
        ? res.activities
            .map((a) => projectWebhookActivityRow(a))
            .filter((a): a is WebhookActivityRow => a !== null)
        : [];
      setRows(projected);
    } catch (_err) {
      if (signal.aborted) return;
      // Literal spec copy — never surface the raw fetch error and never
      // let it bubble up. The rest of the integrations page is unaffected.
      setError(
        "Activity could not be loaded. The integration itself is still usable.",
      );
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }

  function onToggle() {
    if (expanded) {
      setExpanded(false);
      return;
    }
    setExpanded(true);
    // Lazy-load: only fetch the first time, or on retry after an error.
    if (rows === null || error !== null) {
      const controller = new AbortController();
      void load(controller.signal);
    }
  }

  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      style={{ marginTop: 8 }}
      data-testid={`integrations-webhook-activity-${webhookEndpointId}`}
    >
      <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
        type="button"
        style={secondaryButtonStyle}
        onClick={onToggle}
        aria-expanded={expanded}
        data-testid={`integrations-webhook-activity-toggle-${webhookEndpointId}`}
      >
        {expansionCopy.text(expanded ? "Hide rotation & activity" : "Rotation & activity")}
      </button>
      {expanded ? (
        <div
          style={{
            marginTop: 8,
            padding: 10,
            background: "#f8fafc",
            border: "1px solid #e2e8f0",
            borderRadius: 8,
          }}
          data-testid={`integrations-webhook-activity-panel-${webhookEndpointId}`}
        >
          {loading ? (
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              style={mutedStyle}
              data-testid={`integrations-webhook-activity-loading-${webhookEndpointId}`}
            >{expansionCopy.text("Loading activity…")}</p>
          ) : error ? (
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              style={{ ...mutedStyle, color: "#7f1d1d" }}
              data-testid={`integrations-webhook-activity-error-${webhookEndpointId}`}
            >
              {expansionCopy.text(error)}
            </p>
          ) : rows === null || rows.length === 0 ? (
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              style={mutedStyle}
              data-testid={`integrations-webhook-activity-empty-${webhookEndpointId}`}
            >{expansionCopy.text("Webhook activity will appear after test events, retries, rotations, or delivery failures.")}</p>
          ) : (
            <ul style={listStyle}>
              {rows.slice(0, 10).map((r) => {
                const label = WEBHOOK_EVENT_LABELS[r.eventType] ?? r.eventType;
                const actorLabel =
                  r.actor?.displayName ?? r.actor?.email ?? "system";
                const isRotation =
                  r.eventType === "integration.webhook.secret_rotated";
                return (
                  <li
                    key={r.id}
                    style={{
                      padding: "6px 0",
                      borderBottom: "1px solid #e2e8f0",
                    }}
                    data-testid={`integrations-webhook-activity-row-${r.id}`}
                  >
                    <div style={{ fontSize: 13, color: "#0f172a" }}>
                      {expansionCopy.text(isRotation ? (
                        <>
                          <strong>{label}</strong>{expansionCopy.text(" by ")}{actorLabel}
                          {expansionCopy.text(r.previousSecretPrefix ? (
                            <>
                              {expansionCopy.text(" ")}{expansionCopy.text("· previous prefix")}{expansionCopy.text(" ")}
                              <code>{r.previousSecretPrefix}{expansionCopy.text("…")}</code>
                            </>
                          ) : null)}
                        </>
                      ) : (
                        <>
                          <strong>{label}</strong>{expansionCopy.text(" by ")}{actorLabel}
                        </>
                      ))}
                    </div>
                    <div style={mutedStyle}>
                      {formatUserDateTime(r.createdAt)}
                    </div>
                    {expansionCopy.text(isRotation && r.previousSecretValidUntilUtc ? (
                      <div
                        style={{ ...mutedStyle, color: "#0369a1" }}
                        data-testid={`integrations-webhook-activity-grace-${r.id}`}
                      >{expansionCopy.text("grace until")}{expansionCopy.text(" ")}
                        {formatUserDateTime(
                          r.previousSecretValidUntilUtc,
                        )}
                      </div>
                    ) : null)}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}

// -----------------------------------------------------------------------------
// Styles
// -----------------------------------------------------------------------------

const pageStyle: React.CSSProperties = {
  maxWidth: 920,
  margin: "0 auto",
  padding: "32px 24px",
  fontFamily:
    "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
  color: "#0f172a",
};
const titleStyle: React.CSSProperties = {
  fontSize: 24,
  fontWeight: 700,
  marginBottom: 4,
};
const sectionTitleStyle: React.CSSProperties = {
  fontSize: 18,
  fontWeight: 600,
  marginBottom: 12,
};
// PHASE 7 — used inside SignatureDocsPanel to break the new sections
// (idempotency / rotation / retry / etc.) so the panel reads as a
// reference rather than a wall of prose.
const subHeadingStyle: React.CSSProperties = {
  fontSize: 14,
  fontWeight: 600,
  marginTop: 16,
  marginBottom: 4,
  color: "#0f172a",
};
const mutedStyle: React.CSSProperties = { fontSize: 13, color: "#64748b" };
const cardStyle: React.CSSProperties = {
  marginTop: 24,
  padding: 20,
  border: "1px solid #e2e8f0",
  borderRadius: 12,
  background: "#fff",
};
const cardHeaderStyle: React.CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  marginBottom: 12,
};
const summaryGridStyle: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))",
  gap: 12,
};
const summaryStatStyle: React.CSSProperties = {
  padding: 12,
  background: "#f8fafc",
  border: "1px solid #e2e8f0",
  borderRadius: 8,
};
const listStyle: React.CSSProperties = { listStyle: "none", padding: 0, margin: 0 };
const rowStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 12,
  padding: "10px 0",
  borderBottom: "1px solid #e2e8f0",
};
const labelStyle: React.CSSProperties = {
  display: "block",
  fontSize: 13,
  fontWeight: 600,
  marginBottom: 4,
  color: "#334155",
};
const inputStyle: React.CSSProperties = {
  display: "block",
  width: "100%",
  padding: "8px 12px",
  border: "1px solid #cbd5e1",
  borderRadius: 6,
  fontSize: 14,
  fontFamily: "inherit",
  color: "#0f172a",
  background: "#fff",
  boxSizing: "border-box",
};
const primaryButtonStyle: React.CSSProperties = {
  padding: "8px 16px",
  fontWeight: 600,
  color: "var(--btn-primary-color)",
  background: "var(--btn-primary-bg)",
  border: 0,
  borderRadius: 8,
  cursor: "pointer",
  fontSize: 14,
};
const secondaryButtonStyle: React.CSSProperties = {
  padding: "6px 14px",
  fontWeight: 500,
  color: "#0f172a",
  background: "#f1f5f9",
  border: "1px solid #cbd5e1",
  borderRadius: 8,
  cursor: "pointer",
  fontSize: 13,
};
// PHASE 2 — destructive variant used by the revoke dialog. Mirrors the
// danger tone of useConfirmAction for visual consistency.
const dangerButtonStyle: React.CSSProperties = {
  padding: "8px 16px",
  fontWeight: 600,
  color: "#fff",
  background: "#b91c1c",
  border: 0,
  borderRadius: 8,
  cursor: "pointer",
  fontSize: 14,
};
const chipOk: React.CSSProperties = {
  padding: "2px 8px",
  borderRadius: 999,
  background: "#dcfce7",
  color: "#166534",
  fontSize: 12,
  fontWeight: 600,
};
const chipDanger: React.CSSProperties = {
  padding: "2px 8px",
  borderRadius: 999,
  background: "#fee2e2",
  color: "#991b1b",
  fontSize: 12,
  fontWeight: 600,
};
const chipWarn: React.CSSProperties = {
  display: "inline-block",
  padding: "1px 7px",
  borderRadius: 999,
  background: "#fef3c7",
  color: "#92400e",
  fontSize: 11,
  fontWeight: 600,
  marginLeft: 6,
};
const errorBoxStyle: React.CSSProperties = {
  marginTop: 12,
  padding: 12,
  background: "#fef2f2",
  color: "#7f1d1d",
  border: "1px solid #fecaca",
  borderRadius: 8,
  fontSize: 14,
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 12,
  flexWrap: "wrap",
};
// PHASE 7 — admin-only chip carrying the structured error code beside
// the operator-readable message. Distinct visual treatment so it's
// obvious the code is a machine identifier, not part of the prose.
const errorCodeChipStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  padding: "2px 8px",
  borderRadius: 999,
  background: "#fee2e2",
  color: "#7f1d1d",
  fontSize: 12,
  fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, monospace",
  border: "1px solid #fca5a5",
};
// PHASE 7 — page status banner tones. Three deliberate variants
// matching the three states emitted by `PageStatusBanner`. No raw
// JSON, no unbounded copy.
const pageBannerOkStyle: React.CSSProperties = {
  marginTop: 12,
  padding: "10px 14px",
  background: "#ecfdf5",
  color: "#065f46",
  border: "1px solid #6ee7b7",
  borderRadius: 8,
  fontSize: 14,
};
const pageBannerNeutralStyle: React.CSSProperties = {
  marginTop: 12,
  padding: "10px 14px",
  background: "#f1f5f9",
  color: "#0f172a",
  border: "1px solid #cbd5e1",
  borderRadius: 8,
  fontSize: 14,
};
const pageBannerWarnStyle: React.CSSProperties = {
  marginTop: 12,
  padding: "10px 14px",
  background: "#fffbeb",
  color: "#92400e",
  border: "1px solid #fcd34d",
  borderRadius: 8,
  fontSize: 14,
};

// -----------------------------------------------------------------------------
// PHASE 7 — Page status banner.
//
// Three states, derived only from canonical signals already on the page:
//
//   - "Disabled"        → integrations feature flag / secret missing
//                         (we render the dedicated IntegrationsDisabledPanel
//                          elsewhere; the banner is rendered for parity so
//                          the top of the page still answers "what state am
//                          I in?" without scrolling).
//   - "Needs attention" → at least one ACTIVE webhook endpoint has
//                         failureCount > 0 (i.e. consecutive failures
//                         in flight). Count of failing endpoints is
//                         derived from the already-loaded `webhooks`
//                         list — no extra fetch, no fabricated metric.
//   - "Enabled"         → none of the above.
//
// The banner deliberately does NOT show the raw failing-endpoint URL
// — operators click into the webhook list for that detail.
// -----------------------------------------------------------------------------

const PAGE_STATUS_BANNER_TEST_ID = "integrations-page-status-banner" as const;

function PageStatusBanner({
  disabled,
  webhooks,
}: {
  disabled: boolean;
  webhooks: Webhook[] | null;
}) {
  const expansionCopy = useExpansionCopy();
  // While webhooks are still loading, render nothing — the page already
  // shows the "Loading…" placeholder in the lists below. We don't want
  // a flicker between "Enabled" → "Needs attention" once data arrives.
  if (disabled) {
    return (
      <div
        data-testid={PAGE_STATUS_BANNER_TEST_ID}
        data-status="disabled"
        style={pageBannerNeutralStyle}
        role="status"
      >
        <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Disabled")}</strong>{expansionCopy.text(" — admin configuration required.")}</div>
    );
  }
  if (webhooks === null) return null;
  const failing = webhooks.filter(
    (w) => w.status === "ACTIVE" && w.failureCount > 0,
  ).length;
  if (failing > 0) {
    return (
      <div
        data-testid={PAGE_STATUS_BANNER_TEST_ID}
        data-status="needs_attention"
        style={pageBannerWarnStyle}
        role="status"
      >
        <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Needs attention")}</strong>{expansionCopy.text(" — ")}{failing}{" "}{expansionCopy.plural("endpoint", failing === 1)}{expansionCopy.text(" failing.")}</div>
    );
  }
  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      data-testid={PAGE_STATUS_BANNER_TEST_ID}
      data-status="enabled"
      style={pageBannerOkStyle}
      role="status"
    >
      <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Enabled")}</strong>
    </div>
  );
}

// -----------------------------------------------------------------------------
// PHASE 7 — Typed error banner.
//
// Renders a concise operator-readable message + an admin-only machine
// code chip. The raw message is never a JSON envelope (the page only
// sets `error` from `e.message` on apiFetch errors, which the API
// emits as a stable string); we belt-and-braces by stripping anything
// that *looks* like a JSON blob ("{" prefix) before render so even a
// future regression cannot leak the envelope to a normal user.
// -----------------------------------------------------------------------------

function IntegrationsErrorBanner({
  message,
  code,
  isAdmin,
}: {
  message: string;
  code: string | null;
  isAdmin: boolean;
}) {
  const expansionCopy = useExpansionCopy();
  const safe = (() => {
    const trimmed = message.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      return "Could not load integrations.";
    }
    return trimmed.length > 0 ? trimmed : "Could not load integrations.";
  })();
  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      style={errorBoxStyle}
      role="alert"
      data-testid="integrations-error-banner"
    >
      <span>{safe}</span>
      {expansionCopy.text(isAdmin && code ? (
        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          style={errorCodeChipStyle}
          data-testid="integrations-error-code-chip"
        >{expansionCopy.text("code=")}{code}
        </span>
      ) : null)}
    </div>
  );
}

/**
 * PRODUCTION FIX: replaces the raw-JSON error banner that operators were
 * seeing when the deployment had INTEGRATIONS_ENABLED=false or API_KEY_SECRET
 * unset. The backend responds 503 with structured
 * `{ code: "INTEGRATIONS_DISABLED", reason: "secret_missing" | "feature_flag_off" }`
 * — this panel renders that state cleanly with operator-readable copy.
 *
 * Normal users see the title + body only. Workspace OWNER/ADMINs additionally
 * see a "reason=…" chip backed by the safe diagnostics endpoint, so support
 * staff can triage which deployment knob is misconfigured without surfacing
 * raw JSON or secret values.
 */
function IntegrationsDisabledPanel(props: {
  isAdmin: boolean;
  diagnostics:
    | {
        reason: "feature_flag_off" | "secret_missing" | null;
        apiKeySecretBound: boolean;
        apiKeySecretLengthValid: boolean;
        cronSecretBound: boolean;
        envSourceHint: string;
      }
    | null;
}): JSX.Element {
  const expansionCopy = useExpansionCopy();
  const { isAdmin, diagnostics } = props;
  // PV-COPY-001 — the body names the reason the API reported, and only that
  // reason. It used to state "the signing secret is not configured" for every
  // cause, including a deployment that had simply switched integrations off.
  // Without diagnostics (everyone but an administrator) the reason is not
  // known here, and the copy does not guess one.
  const reason = diagnostics?.reason ?? null;
  const body =
    reason === "secret_missing"
      ? "Integrations are disabled because the API key signing secret is not configured in the running API environment."
      : reason === "feature_flag_off"
        ? "Integrations are switched off for this deployment. API keys, webhooks and connectors stay unavailable until a platform administrator turns them on."
        : "Integrations are unavailable on this deployment right now, so API keys, webhooks and connectors cannot be created or used.";
  return (
    <section data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      data-testid="integrations-disabled-panel"
      data-integrations-disabled-reason={reason ?? "unknown"}
      style={{
        marginTop: 12,
        padding: 16,
        background: "#f8fafc",
        border: "1px solid #cbd5e1",
        borderRadius: 8,
        maxWidth: 640,
      }}
    >
      <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ fontSize: 16, fontWeight: 600, color: "#0f172a", margin: 0 }}>{expansionCopy.text("Integrations are not available on this workspace.")}</h2>
      <p
        style={{
          fontSize: 14,
          color: "#475569",
          marginTop: 8,
          marginBottom: 0,
        }}
      >
        {body}
      </p>
      {/*
        PV-COPY-001 — the configuration flags are support detail, not the
        message. They sit behind a disclosure an administrator opens when
        triaging, instead of leading the panel beside the explanation.
      */}
      {expansionCopy.text(isAdmin && diagnostics ? (
        <details
          data-testid="integrations-disabled-admin-detail"
          style={{ marginTop: 12 }}
        >
          <summary style={{ fontSize: 13, cursor: "pointer" }}>{expansionCopy.text("Technical details")}</summary>
        <div
          style={{
            marginTop: 8,
            display: "flex",
            flexWrap: "wrap",
            gap: 6,
          }}
        >
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            data-testid="integrations-disabled-reason-chip"
            style={{
              display: "inline-flex",
              alignItems: "center",
              padding: "2px 8px",
              borderRadius: 999,
              background: "#e2e8f0",
              color: "#0f172a",
              fontSize: 12,
              fontFamily:
                "ui-monospace, SFMono-Regular, Menlo, Monaco, monospace",
            }}
          >{expansionCopy.text("reason=")}{expansionCopy.text(diagnostics.reason ?? "unknown")}
          </span>
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            style={{
              display: "inline-flex",
              alignItems: "center",
              padding: "2px 8px",
              borderRadius: 999,
              background: "#e2e8f0",
              color: "#0f172a",
              fontSize: 12,
              fontFamily:
                "ui-monospace, SFMono-Regular, Menlo, Monaco, monospace",
            }}
          >{expansionCopy.text("apiKeySecret=")}{expansionCopy.text(diagnostics.apiKeySecretBound
              ? diagnostics.apiKeySecretLengthValid
                ? "ok"
                : "too_short"
              : "unbound")}
          </span>
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            style={{
              display: "inline-flex",
              alignItems: "center",
              padding: "2px 8px",
              borderRadius: 999,
              background: "#e2e8f0",
              color: "#0f172a",
              fontSize: 12,
              fontFamily:
                "ui-monospace, SFMono-Regular, Menlo, Monaco, monospace",
            }}
          >{expansionCopy.text("cronSecret=")}{expansionCopy.text(diagnostics.cronSecretBound ? "ok" : "unbound")}
          </span>
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            style={{
              display: "inline-flex",
              alignItems: "center",
              padding: "2px 8px",
              borderRadius: 999,
              background: "#e2e8f0",
              color: "#0f172a",
              fontSize: 12,
              fontFamily:
                "ui-monospace, SFMono-Regular, Menlo, Monaco, monospace",
            }}
          >{expansionCopy.text("envSource=")}{diagnostics.envSourceHint}
          </span>
        </div>
        </details>
      ) : null)}
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
        style={{
          fontSize: 13,
          color: "#64748b",
          marginTop: 12,
          marginBottom: 0,
        }}
      >{expansionCopy.text("If you expected integrations to be available, contact your platform administrator or consult the deployment runbook for next steps.")}</p>
    </section>
  );
}
const disclosureBoxStyle: React.CSSProperties = {
  marginTop: 16,
  padding: 16,
  background: "#fff7ed",
  border: "1px solid #fed7aa",
  borderRadius: 12,
};
const codeBlockStyle: React.CSSProperties = {
  display: "block",
  marginTop: 8,
  padding: "10px 12px",
  background: "#0f172a",
  color: "#f8fafc",
  fontSize: 13,
  borderRadius: 6,
  fontFamily: "Menlo, Consolas, monospace",
  wordBreak: "break-all",
};
const modalBackdropStyle: React.CSSProperties = {
  position: "fixed",
  inset: 0,
  background: "rgba(15, 23, 42, 0.6)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  zIndex: 1000,
  padding: 16,
};
const modalStyle: React.CSSProperties = {
  background: "#fff",
  borderRadius: 12,
  padding: 24,
  maxWidth: 480,
  width: "100%",
  boxShadow: "0 20px 60px rgba(15, 23, 42, 0.25)",
};

function statusBadgeStyle(status: string): React.CSSProperties {
  const active = status === "ACTIVE";
  return {
    padding: "4px 10px",
    fontSize: 12,
    fontWeight: 600,
    background: active ? "#dcfce7" : "#f1f5f9",
    border: `1px solid ${active ? "#86efac" : "#cbd5e1"}`,
    color: active ? "#166534" : "#475569",
    borderRadius: 999,
  };
}
