"use client";
import {useClosureCopy} from "../../lib/closure-copy/use-closure-copy";
import { useBusinessCopy as useExpansionCopy } from "../../lib/business-copy/use-business-copy";

/**
 * PHASE 38.6 — Canonical page-level route gate.
 *
 * Renders one of six structured states based on the canonical
 * `resolveRouteAccess()` decision:
 *
 *   - ALLOWED                → renders children
 *   - NEEDS_ORGANIZATION     → "Create or switch organization" panel
 *   - NEEDS_PERSONAL_OR_ORG  → account settings / organizations panel (recovery path, A1-04)
 *   - DENIED_NO_CAPABILITY   → "Request access" panel
 *   - NEEDS_UPGRADE          → "Upgrade" panel
 *   - PLATFORM_ADMIN_ONLY    → "Platform administration only" panel
 *
 * The header used to say this state "renders nothing (matches sidebar hide)",
 * two lines above the rule that it NEVER renders a blank page. The code renders
 * a structured panel — see the PRODUCTION FIX note on that branch — and the
 * summary had not followed it.
 *
 * Hard rules:
 *
 *   1. NEVER renders a blank page. Every denied state has a structured
 *      panel with primary + (optional) secondary action.
 *   2. NEVER consults workflow / persona. Access is upstream-decided.
 *   3. Reads only the canonical envelope — no fetches, no separate
 *      capability checks. Capability map comes from the envelope.
 *
 * HTTP STATUS (AUD-0016, decided 2026-11-10). A denied or concealed page
 * answers 200, because this gate runs in the client after the (app) layout
 * has streamed and the status is already sent. That is deliberate: the API
 * enforces every one of these boundaries on its own, the body carries no
 * content of the gated page (only the generic panel), and (app) pages are not
 * crawl targets. Resolving the status in middleware, as the runbook boundary
 * does, would add an API round trip to every signed-in navigation and turn an
 * API blip into a 404 for a user who is allowed in. Do that only for a route
 * whose BODY must not render for the wrong user (see
 * lib/runbooks/request-authorization.ts). Monitors and link checkers must not
 * read a 200 here as "the page exists for this user".
 */

import type { ReactNode } from "react";
import {
  accessStateToDenialReason,
  denialReasonHeadline,
  denialReasonGuidance,
} from "@proovra/shared";

import {
  usePersonalSpaceFragment,
  usePlatformContext,
  useWorkspaceFragment,
} from "../../lib/platform-context";
import { getRouteDefinition } from "../../lib/navigation/routeRegistry";
import { resolveRouteAccess } from "../../lib/navigation/routeAccessResolver";
import { routeAccessInputFromEnvelope } from "../../lib/navigation/useRouteDestination";
import { hasNoContextYet, isContextLoadFailure } from "../../lib/platform-context/types";
import { ProovraDenialState } from "../feedback/ProovraDenialState";
import { ProovraSystemState, type SystemStateAction } from "../feedback/ProovraSystemState";
import { SignedOutAppState } from "./SignedOutAppState";
import { useActiveSpaceBillingAuthority } from "../../lib/billing/active-space-billing";

export function PageRouteGate({
  routeId,
  children,
}: {
  routeId: string;
  children: ReactNode;
}) {
  const closureCopy = useClosureCopy();
  const expansionCopy = useExpansionCopy();
  const { envelope, state, refresh } = usePlatformContext();
  // PERSONAL-FIRST RESCUE fragments come from the centralized
  // platform-context hooks — direct envelope reads for the workspace
  // fragment are forbidden outside lib/platform-context (see
  // phase-g4-tenancy-cleanup.test.ts).
  const workspaceFragment = useWorkspaceFragment();
  const personalSpaceFragment = usePersonalSpaceFragment();
  // B2A-F-23 / B3A-F-004 — "View plans" opens the VIEWER's own billing; it is
  // only offered to the payer of the active workspace.
  const billingAuthority = useActiveSpaceBillingAuthority();
  const route = getRouteDefinition(routeId);
  /*
   * ADM-P3-011 — AN UNKNOWN ROUTE ID FAILS CLOSED.
   *
   * This rendered `children`. The reasoning was that treating an unregistered
   * route as a hard denial "would make the gate too dangerous during
   * incremental migration", with a development-only console warning and a
   * silent production fallback so a typo could not brick the app.
   *
   * The trade was the wrong way round, and it was not hypothetical. Two admin
   * detail pages gated on `admin.contactSales` and `admin.demoRequests` — ids
   * that exist nowhere in the registry, which carries
   * `platform.contact_sales_detail` and `platform.demo_request_detail` for
   * exactly those pages. Both had been rendering with their page-level gate
   * doing nothing at all. Nothing broke, nothing was reported, and nobody saw
   * the console warning, because a warning in a development console is not a
   * gate.
   *
   * A typo that shows a denial to the person who made it is found in minutes.
   * A typo that renders a protected page to everyone is found by an audit.
   *
   * THIS CANNOT BRICK A PAGE, because it cannot reach production:
   * `__tests__/route-registry-coverage.test.mjs` fails when any `routeId` used
   * anywhere in the tree has no registry entry. The fallback existed to make
   * an unregistered id survivable; the test makes it impossible instead, which
   * is the stronger of the two.
   */
  if (!route) {
    if (
      process.env.NODE_ENV !== "production" &&
      typeof console !== "undefined"
    ) {
      console.warn(
        `[PageRouteGate] Unknown routeId "${routeId}" has no entry in routeRegistry. Access is DENIED. Register this id in lib/navigation/routeRegistry.`,
      );
    }
    return (
      <ProovraDenialState
        kind="forbidden"
        title={expansionCopy.text("This page is not available")}
        message={closureCopy.text("This part of the console is not configured for access. Contact support if you expected to reach it.")}
        testId="route-gate-unknown-route"
      />
    );
  }

  // No envelope yet: the context has
  // not decided, so neither may this gate. Reading the missing envelope as "no
  // workspace" showed "Workspace setup required" on /home while it loaded.
  if (hasNoContextYet(state)) {
    return (
      <div data-closure-ui={closureCopy.locale}
        data-page-route-gate-state="resolving"
        role="status"
        aria-live="polite"
        aria-busy="true"
        style={{ minHeight: "60vh" }}
      >
        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          style={{
            position: "absolute",
            width: 1,
            height: 1,
            overflow: "hidden",
            clip: "rect(0 0 0 0)",
            whiteSpace: "nowrap",
          }}
        >{expansionCopy.text("Checking whether this area is available in your workspace…")}</span>
      </div>
    );
  }

  // F-18 — the context could not be LOADED (network, timeout, server error,
  // schema mismatch) and there is no earlier envelope. That is not an access
  // decision: without this branch the resolver read the missing envelope as
  // "Requires permission" / "Workspace setup required". Say what happened and
  // offer the one action that can fix it. Retrying is explicit — never
  // automatic — so a broken service cannot put the page in a loop.
  if (isContextLoadFailure(state) && state.name === "FAILED") {
    const schema = state.errorCode === "SCHEMA_VERSION_MISMATCH";
    return (
      <div data-closure-ui={closureCopy.locale}
        data-page-route-gate
        data-page-route-gate-state="CONTEXT_UNAVAILABLE"
        data-page-route-gate-route-id={routeId}
        data-page-route-gate-denial-reason=""
        data-page-route-gate-actions
        data-testid={`route-gate-${routeId}`}
      >
        <ProovraSystemState
          kind={schema ? "unavailable" : "server-error"}
          context="authenticated"
          presentation="contained"
          statusLabel={schema ? "Update available" : "Not loaded"}
          title={expansionCopy.text(schema ? "Reload to continue" : "We couldn\u2019t load your workspace")}
          message={
            schema
              ? closureCopy.text("A newer version of PROOVRA is available. Reload the page to continue.")
              : closureCopy.text("This page could not be loaded because PROOVRA could not be reached. Nothing about your access has changed. Check your connection and try again.")
          }
          actions={[
            schema
              ? {
                  label: closureCopy.text("Reload page"),
                  onClick: () => window.location.reload(),
                  variant: "primary",
                  testId: "page-route-gate-reload",
                }
              : {
                  label: closureCopy.text("Try again"),
                  onClick: () => void refresh(),
                  variant: "primary",
                  testId: "page-route-gate-retry",
                },
          ]}
          supportReference={state.requestId}
          testId={`route-gate-panel-${routeId}`}
        />
      </div>
    );
  }

  // The input is built by the one helper every link to this page also uses
  // (`useCanOpenRoute`), so a link cannot be shown on facts the gate refuses.
  const access = resolveRouteAccess(
    routeAccessInputFromEnvelope(route, envelope, workspaceFragment, personalSpaceFragment),
  );

  if (access.canLoad) return <>{children}</>;

  // PRO-075: the context refused the SESSION (401), not the workspace. With no
  // envelope, the resolver reads that as "no workspace" or "no
  // permission", which would show a state about plans and roles to someone who only
  // needs to sign in (again: a session can expire while a page is open). A
  // route that loads with no context (an invitation page) still loads: it
  // handles the signed-out visitor itself.
  //
  // It is a refusal like every other branch below, so it carries the same
  // gate markers (`data-page-route-gate*`, `route-gate-<id>`) with the state
  // AUTH_REQUIRED: tools and tests that ask "did the gate refuse this route?"
  // read one contract, whatever the reason was.
  if (state.name === "FAILED" && state.errorCode === "AUTH_REQUIRED") {
    return (
      <div data-closure-ui={closureCopy.locale}
        data-page-route-gate
        data-page-route-gate-state="AUTH_REQUIRED"
        data-page-route-gate-route-id={routeId}
        data-page-route-gate-denial-reason="AUTH_REQUIRED"
        data-page-route-gate-actions
        data-testid={`route-gate-${routeId}`}
      >
        <SignedOutAppState
          presentation="contained"
          pathname={typeof window === "undefined" ? null : window.location.pathname}
          search={typeof window === "undefined" ? "" : window.location.search}
        />
      </div>
    );
  }

  if (access.accessState === "PLATFORM_ADMIN_ONLY") {
    // PRODUCTION FIX: previously this branch returned `null`, leaving
    // non-platform-admin users on a blank URL whenever they typed a
    // platform-admin route directly (e.g. `/admin/platform/observability`).
    // That violates this component's own header rule: "NEVER renders a
    // blank page. Every denied state has a structured panel with primary
    // + (optional) secondary action."
    //
    // The sidebar / cmd-K / All Tools still correctly hide these routes
    // from non-admins via `canSeeNav: false`. This panel only renders
    // when a non-admin reaches the URL by direct navigation (typed URL,
    // bookmark, stale email link, copy-pasted from a peer).
    const canonicalReason = accessStateToDenialReason(access.accessState);
    const headline = canonicalReason
      ? denialReasonHeadline(canonicalReason)
      : "Platform administration only";
    const subtitle =
      access.reason && access.reason.length > 0
        ? access.reason
        : canonicalReason
          ? denialReasonGuidance(canonicalReason)
          : "This surface is restricted to platform administrators.";
    const adminActions: SystemStateAction[] = [
      {
        label: "Back to home",
        href: "/home",
        variant: "primary",
        testId: "page-route-gate-primary-action",
      },
      // /tools is INTERNAL/notFound for everyone except platform admins;
      // self-serve users landing here from a stale URL must not be sent
      // to a 404 surface.
      ...(envelope?.platform?.isPlatformAdmin === true
        ? [
            {
              label: "Browse all tools",
              href: "/tools",
              variant: "secondary" as const,
              testId: "page-route-gate-all-tools",
            },
          ]
        : []),
    ];
    return (
      <div data-closure-ui={closureCopy.locale}
        data-page-route-gate
        data-page-route-gate-state={access.accessState}
        data-page-route-gate-route-id={routeId}
        data-page-route-gate-denial-reason={canonicalReason ?? ""}
        data-page-route-gate-actions
        data-testid={`route-gate-${routeId}`}
      >
        <ProovraDenialState
          kind="forbidden"
          statusLabel={route.label}
          title={headline}
          message={subtitle}
          actions={adminActions}
          testId={`route-gate-panel-${routeId}`}
        />
      </div>
    );
  }

  // Every other denied state renders a structured panel.
  // PHASE 4 — denial copy flows through the Phase 3 canonical
  // `DenialReason` vocabulary in `@proovra/shared`. The route resolver
  // still provides a route-specific `access.reason` (with the
  // workspace-id-of-the-day phrasing, etc.) which we preserve as the
  // subtitle; the headline + fallback guidance come from the canonical
  // helpers so copy stays consistent across every gate surface
  // (PageRouteGate, AccessGate, tools page, command palette).
  const canonicalReason = accessStateToDenialReason(access.accessState);
  const headline = canonicalReason
    ? denialReasonHeadline(canonicalReason)
    : "This surface is not available";
  // Route-specific guidance > resolver-provided reason > canonical fallback.
  // The route-specific copy is the only place the registry can tell a Viewer
  // "ask your workspace owner" instead of the generic "request access".
  const billingElsewhere =
    billingAuthority.canManage !== true &&
    (access.primaryAction?.href === "/billing" || access.secondaryAction?.href === "/billing");
  const baseSubtitle =
    route.denialGuidance && route.denialGuidance.length > 0
      ? route.denialGuidance
      : access.reason && access.reason.length > 0
        ? access.reason
        : canonicalReason
          ? denialReasonGuidance(canonicalReason)
          : "";
  const subtitle =
    billingElsewhere && billingAuthority.canManage === false
      ? `${baseSubtitle} ${billingAuthority.askCopy}`.trim()
      : baseSubtitle;
  const primaryAction =
    billingElsewhere && access.primaryAction?.href === "/billing" ? null : access.primaryAction;
  const secondaryAction =
    billingElsewhere && access.secondaryAction?.href === "/billing" ? null : access.secondaryAction;
  const denialText = (text: string) => expansionCopy.locale === "de" ? (denialLabels.get(text) ?? text) : text;
  const deniedActions: SystemStateAction[] = [
    ...(primaryAction
      ? [
          {
            label: primaryAction.label,
            href: primaryAction.href,
            variant: "primary" as const,
            testId: "page-route-gate-primary-action",
          },
        ]
      : []),
    ...(secondaryAction
      ? [
          {
            label: secondaryAction.label,
            href: secondaryAction.href,
            variant: "secondary" as const,
            testId: "page-route-gate-secondary-action",
          },
        ]
      : []),
    // /tools is INTERNAL/notFound for non-admins — only offer it to
    // platform admins so self-serve users are never sent to a 404.
    ...(envelope?.platform?.isPlatformAdmin === true
      ? [
          {
            label: "Browse all tools",
            href: "/tools",
            variant: "text" as const,
            testId: "page-route-gate-all-tools",
          },
        ]
      : []),
  ];
  return (
    <div data-closure-ui={closureCopy.locale} data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      data-page-route-gate
      data-page-route-gate-state={access.accessState}
      data-page-route-gate-route-id={routeId}
      data-page-route-gate-denial-reason={canonicalReason ?? ""}
      data-page-route-gate-actions
      // Phase 2.7Z+ — route-stable e2e testid so e2e can wait for "the
      // gate panel is on screen for this route id" without coupling to
      // the runtime access state.
      data-testid={`route-gate-${routeId}`}
    >
      <ProovraDenialState
        kind="forbidden"
        statusLabel={denialText(route.label)}
        title={denialText(headline)}
        message={denialText(subtitle)}
        actions={deniedActions.map((action) => ({ ...action, label: denialText(action.label) }))}
        testId={`route-gate-panel-${routeId}`}
      />
    </div>
  );
}

// PHASE 4 — `deniedHeadline` removed in favour of the canonical
// `denialReasonHeadline` from `@proovra/shared`. The headline used to
// be a local function with one `switch` per denial state; that copy
// was duplicated by `AccessGate.tsx` and the Tools page. The Phase 3
// `denial-vocabulary` module is now the single source of truth.

const denialLabels = new Map<string, string>([
  ["Account settings", "Kontoeinstellungen"],
  ["Billing & plan", "Abrechnung & Tarif"],
  ["Search", "Suche"],
  ["Capture", "Erfassen"],
  ["Intake links", "Eingangslinks"],
  ["Back to home", "Zur Startseite"],
  ["Permission required", "Berechtigung erforderlich"],
  ["Your role doesn't include the permissions this surface needs. Ask a workspace owner or admin to change your role.", "Ihre Rolle umfasst nicht die erforderlichen Berechtigungen. Bitten Sie einen Inhaber oder Administrator des Arbeitsbereichs, Ihre Rolle zu ändern."],
  ["Intake links are included in paid plans and are managed by a workspace's owners, admins, and members. On a plan without intake links, open Billing to change plan; in a workspace you were invited to, ask its owner for member access.", "Eingangslinks sind in kostenpflichtigen Tarifen enthalten. Inhaber, Administratoren und Mitglieder des Arbeitsbereichs können sie verwalten. Falls Ihr Tarif keine Eingangslinks enthält, wechseln Sie unter „Abrechnung“ den Tarif. Wurden Sie in einen Arbeitsbereich eingeladen, bitten Sie den Inhaber um Zugriff als Mitglied."],
]);
