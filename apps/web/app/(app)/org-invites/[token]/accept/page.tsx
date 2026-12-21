"use client";
import {useClosureCopy} from "../../../../../lib/closure-copy/use-closure-copy";
import {useCollaborationCopy as useExpansionCopy} from "../../../../../lib/collaboration-copy/use-collaboration-copy";
import { toSafeUserError } from "../../../../../lib/feedback/toSafeUserError";
import { ProovraSystemState } from "../../../../../components/feedback/ProovraSystemState";

/**
 * Phase 2.7X Stage 4 — Organization invite acceptance page.
 *
 * Reachable by invitees who received an invite token. Calls
 * `POST /v1/org-invites/accept` with the token in the BODY (B-15 — never in
 * the request path) and shows the result.
 *
 * Hard rules:
 *   - The token is in the URL; we never log it client-side beyond
 *     the displayed prompt.
 *   - On success we redirect to /organizations/[id] for the bound
 *     org so the new member sees their landing context.
 *   - Phase 2 Blocker 1 — when the accepted invite completes a
 *     brand-new-owner enterprise provisioning, the API returns a
 *     `setupRedirect` (the enterprise setup wizard). When present we
 *     honour it instead of the default org landing, so the owner lands
 *     straight in setup with NO manual admin follow-up.
 *   - 410 / 404 / etc. errors are surfaced cleanly with the API's
 *     message; no analytics tracking on those (invite tokens are
 *     governance signals, not telemetry events).
 */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";

import { apiFetch, isApiResponseError } from "../../../../../lib/api";
import { withLegacyRouteFallback } from "../../../../../lib/api/legacy-route-fallback";
import { PageRouteGate } from "../../../../../components/navigation/PageRouteGate";
import { usePlatformContext } from "../../../../../lib/platform-context";
import type { OrganizationInvitationLookup } from "@proovra/shared";
import { OrgInvitationPolicyNotice } from "../../../../../components/organizations/OrgInvitationPolicyNotice";

type State =
  | { kind: "idle" }
  | { kind: "accepting" }
  | {
      kind: "ok";
      organizationId: string;
      role: string;
      setupRedirect?: string;
      // PHASE 5 §8.2 (2026-07-22) — explicit workspace grants consumed
      // from the accept response (empty = governance-only invite).
      assignedWorkspaceIds: string[];
      refusedWorkspaceCount: number;
    }
  | { kind: "error"; status: number; message: string; code?: string };

/**
 * PRO-072: what the invitation grants, read BEFORE accepting.
 *
 * The page used to say "This does NOT grant you access to workspace
 * evidence, cases, or reviewer queues" for every invitation, while accepting
 * wrote the invitation's workspace assignments (up to workspace ADMIN). It now
 * asks POST /v1/org-invites/lookup, which reads the same assignments the
 * accept transaction acts on, and states them.
 */
type Lookup =
  | { phase: "loading" }
  | { phase: "ready"; view: OrganizationInvitationLookup }
  | { phase: "unavailable" }
  | { phase: "failed" };

const WORKSPACE_ROLE_WORDS: Record<string, string> = {
  VIEWER: "Viewer: can open and read its evidence, cases and reports",
  MEMBER: "Member: can capture and work on its evidence and cases",
  ADMIN: "Admin: can manage the workspace, its members and its settings",
};

function workspaceRoleWords(role: string): string {
  return WORKSPACE_ROLE_WORDS[role] ?? role;
}

/** The role as a word: the raw value read "You are now a ORG_MEMBER". */
function orgRoleLabel(role: string): string {
  const words: Record<string, string> = {
    ORG_OWNER: "owner",
    ORG_ADMIN: "administrator",
    ORG_SECURITY_ADMIN: "security administrator",
    ORG_BILLING_ADMIN: "billing administrator",
    ORG_AUDITOR: "auditor",
    ORG_MEMBER: "member",
  };
  return words[role] ?? "member";
}

export default function OrgInviteAcceptPage() {
  // Phase A.1 — wrapped in PageRouteGate per `account.org-invite-accept`
  // registry entry. The PageRouteGate handles unauth / envelope-loading
  // states consistently; the inner component owns the accept flow.
  return (
    <PageRouteGate routeId="account.org-invite-accept">
      <OrgInviteAcceptPageInner />
    </PageRouteGate>
  );
}

function OrgInviteAcceptPageInner() {
  const closureCopy = useClosureCopy();
  const expansionCopy = useExpansionCopy();
  const params = useParams<{ token: string }>();
  const router = useRouter();
  const { refresh, envelope, switchWorkspace } = usePlatformContext();
  const token = params?.token ?? "";

  const [state, setState] = useState<State>({ kind: "idle" });
  const [lookup, setLookup] = useState<Lookup>({ phase: "loading" });
  const [switchNotice, setSwitchNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!token) {
      setLookup({ phase: "unavailable" });
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const view = (await apiFetch("/v1/org-invites/lookup", {
          method: "POST",
          body: JSON.stringify({ token }),
        })) as OrganizationInvitationLookup;
        if (!cancelled) setLookup({ phase: "ready", view });
      } catch (err) {
        if (cancelled) return;
        setLookup(
          isApiResponseError(err) && err.statusCode === 404 ? { phase: "unavailable" } : { phase: "failed" },
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token]);

  const accept = useCallback(async () => {
    if (!token) {
      setState({
        kind: "error",
        status: 400,
        message: "Missing invite token.",
      });
      return;
    }
    setState({ kind: "accepting" });
    try {
      // Phase O-blockers / D-1 — apiFetch already returns parsed JSON.
      // COMPAT — an API older than this build has only the path form (it
      // answers ROUTE_NOT_FOUND for the body form); that one call is sent then.
      const data = (await withLegacyRouteFallback(
        () =>
          apiFetch("/v1/org-invites/accept", {
            method: "POST",
            body: JSON.stringify({ token }),
          }),
        () => apiFetch(`/v1/org-invites/${encodeURIComponent(token)}/accept`, { method: "POST" }),
      )) as {
        organizationId: string;
        role: string;
        // PHASE 5 §8.2 — explicit workspace grants (empty/absent =
        // governance-only invite).
        assignedWorkspaceIds?: string[];
        // A workspace the invitation named and could not grant (no free seat).
        refusedWorkspaceCount?: number;
        // Phase 2 Blocker 1 — present only when a brand-new-owner
        // enterprise provisioning completed on this accept.
        enterpriseWorkspaceId?: string;
        setupRedirect?: string;
      };
      setState({
        kind: "ok",
        organizationId: data.organizationId,
        role: data.role,
        setupRedirect: data.setupRedirect,
        assignedWorkspaceIds: Array.isArray(data.assignedWorkspaceIds)
          ? data.assignedWorkspaceIds
          : [],
        refusedWorkspaceCount: data.refusedWorkspaceCount ?? 0,
      });
      // Phase 5 (account-menu refactor, 2026-07-21) — re-fetch the canonical
      // platform-context envelope so the newly-joined organization appears in
      // the account-menu Workspace Switcher immediately, without a hard
      // reload. Personal Space is untouched server-side and always remains;
      // the account is never merged or converted — only the list of
      // switchable spaces grows. Fire-and-forget: the redirect below does not
      // depend on it.
      void refresh();
    } catch (err: unknown) {
      const message =
        toSafeUserError(err, { message: "Failed to accept invite." }).message;
      const status =
        typeof (err as { statusCode?: number }).statusCode === "number"
          ? ((err as { statusCode: number }).statusCode)
          : 0;
      // PHASE 5 §8 (2026-07-22) — token preservation through auth
      // redirects: an unauthenticated accept bounces to /login with THIS
      // page as the `next` target, so the invite token survives the
      // sign-in round-trip (both the password flow and the OAuth
      // callback honour next/proovra-return-url).
      if (status === 401) {
        const here = `/org-invites/${encodeURIComponent(token)}/accept`;
        router.push(`/login?next=${encodeURIComponent(here)}`);
        return;
      }
      const code = isApiResponseError(err) ? err.code : undefined;
      setState({ kind: "error", status, message, code });
    }
  }, [token, refresh, router]);

  useEffect(() => {
    // PHASE 5 §8.2 — NO automatic redirect when workspaces were
    // assigned: the member chooses which workspace to open (or the org
    // landing). Auto-redirect stays only for governance-only accepts
    // (the previous behavior) and the enterprise setup wizard.
    if (state.kind === "ok" && state.assignedWorkspaceIds.length === 0 && state.refusedWorkspaceCount === 0) {
      // Phase 2 Blocker 1 — an enterprise setup redirect (when the
      // brand-new-owner provisioning completed) takes precedence over
      // the default org landing.
      const destination =
        state.setupRedirect ?? `/organizations/${state.organizationId}`;
      const t = setTimeout(() => {
        router.push(destination);
      }, 1500);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [state, router]);

  // PHASE 5 §8.2 — workspace display names from the refreshed envelope
  // (refresh() fires on accept success; until it lands, a neutral label).
  const workspaceName = useCallback(
    (workspaceId: string): string => {
      const orgs = envelope?.contextOptions?.organizations ?? [];
      for (const org of orgs) {
        for (const ws of org.workspaces) {
          if (ws.workspaceId === workspaceId) {
            return ws.workspaceName ?? "Workspace";
          }
        }
      }
      return "Workspace";
    },
    [envelope],
  );

  const openWorkspace = useCallback(
    async (workspaceId: string) => {
      // Explicit, user-initiated switch — never automatic (§8.2).
      setSwitchNotice(null);
      // NEW-RG-15-1 (M174 pattern) — switchWorkspace answers false, without
      // throwing, when the switch did not happen. Pushing /home then opened
      // Home under the previous workspace with no word said. Stop with a notice.
      let switched: boolean | void = false;
      try {
        switched = await switchWorkspace(workspaceId);
      } catch {
        switched = false;
      }
      if (switched === false) {
        setSwitchNotice(
          "PROOVRA could not switch to that workspace, so it was not opened. You are still in your previous workspace.",
        );
        return;
      }
      router.push("/home");
    },
    [switchWorkspace, router],
  );

  return (
    <div data-closure-ui={closureCopy.locale}
      style={{ padding: "1.5rem", maxWidth: 560 }}
      data-phase-2-7x-org-invite-accept
      data-token-present={token ? "true" : "false"}
    >
      <h1>{expansionCopy.text("Accept organization invite")}</h1>
      {state.kind === "idle" || state.kind === "accepting" ? <InvitationGrants lookup={lookup} /> : null}

      {state.kind === "idle" && acceptable(lookup) && (
        <button
          type="button"
          data-action="accept-invite"
          onClick={() => void accept()}
          style={{
            padding: "0.5rem 0.9rem",
            border: "1px solid currentColor",
            borderRadius: 4,
            fontSize: 14,
          }}
        >{expansionCopy.text("Accept invite")}</button>
      )}

      {state.kind === "accepting" && (
        <div data-state="accepting" style={{ opacity: 0.7 }}>{expansionCopy.text("Accepting…")}</div>
      )}

      {state.kind === "ok" && (
        <div
          data-state="accepted"
          role="status"
          style={{
            padding: "0.75rem",
            border: "1px solid #4a4",
            borderRadius: 6,
            background: "rgba(76,170,76,0.06)",
          }}
        >
          {state.assignedWorkspaceIds.length === 0 ? (
            state.refusedWorkspaceCount > 0 ? (
              <span data-state="workspace-refused">{expansionCopy.text("You are now a ")}{expansionCopy.text(orgRoleLabel(state.role))}{expansionCopy.text(" of the organization, but the workspace you were invited to has no seat free, so you can't open it yet. Ask an organization administrator to free a seat.")}</span>
            ) : (
              <>{expansionCopy.text("You are now a ")}{expansionCopy.text(orgRoleLabel(state.role))}{expansionCopy.text(" of the organization. Redirecting…")}</>
            )
          ) : (
            <>{expansionCopy.text("You are now a ")}{expansionCopy.text(orgRoleLabel(state.role))}{expansionCopy.text(" of the organization")}{state.assignedWorkspaceIds.length === 1
                ? expansionCopy.text(" with access to one workspace.")
                : expansionCopy.text(` with access to ${state.assignedWorkspaceIds.length} workspaces.`)}
            </>
          )}
          {/* PHASE 5 §8.2 — chooser for assigned workspaces (explicit,
              user-initiated switch; single assignment gets one button,
              multiple get a list). */}
          {state.assignedWorkspaceIds.length > 0 && (
            <ul
              data-assigned-workspaces
              style={{ listStyle: "none", padding: 0, marginTop: 8 }}
            >
              {state.assignedWorkspaceIds.map((workspaceId) => (
                <li key={workspaceId} style={{ marginTop: 6 }}>
                  <button
                    type="button"
                    data-action="open-workspace"
                    data-workspace-id={workspaceId}
                    onClick={() => void openWorkspace(workspaceId)}
                    style={{
                      padding: "0.4rem 0.8rem",
                      border: "1px solid currentColor",
                      borderRadius: 4,
                      fontSize: 14,
                    }}
                  >{expansionCopy.text("Open ")}{workspaceName(workspaceId)}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {switchNotice ? (
            <p role="alert" data-state="workspace-switch-refused" style={{ marginTop: 8 }}>
              {switchNotice}
            </p>
          ) : null}
          <div style={{ marginTop: 8 }}>
            <Link
              href={state.setupRedirect ?? `/organizations/${state.organizationId}`}
            >
              {state.setupRedirect ? expansionCopy.text("Continue to setup") : expansionCopy.text("Open organization")}
            </Link>
          </div>
        </div>
      )}

      {state.kind === "error" && state.code === "ACCOUNT_PASSWORD_PROOF_REQUIRED" && (
        <div data-state="password-proof-required">
          <ProovraSystemState
            context="authenticated"
            presentation="contained"
            kind="invitation-invalid"
            testId="org-invite-password-proof"
            title={expansionCopy.text("Set a new password to take ownership")}
            message={closureCopy.text("This invitation makes you the owner of an organization and is still valid. Send yourself a password reset at the invited address, set a new password, then open this invitation again.")}
            actions={[
              { label: closureCopy.text("Reset password"), href: "/forgot-password", variant: "primary" },
              { label: closureCopy.text("Return to dashboard"), href: "/home", variant: "secondary" },
            ]}
          />
        </div>
      )}

      {state.kind === "error" && state.code === "EMAIL_NOT_VERIFIED" && (
        <div data-state="email-unverified">
          <ProovraSystemState
            context="authenticated"
            presentation="contained"
            kind="invitation-invalid"
            testId="org-invite-email-unverified"
            title={expansionCopy.text("Verify your email first")}
            message={closureCopy.text("This invitation can only be accepted from a verified address. Verify your email, then open this invitation again.")}
            actions={[{ label: closureCopy.text("Return to dashboard"), href: "/home", variant: "primary" }]}
          />
        </div>
      )}

      {state.kind === "error" &&
        state.code !== "ACCOUNT_PASSWORD_PROOF_REQUIRED" &&
        state.code !== "EMAIL_NOT_VERIFIED" && (() => {
          const refusal = orgInviteRefusal(state.code, state.status);
          return (
            <div data-closure-ui={closureCopy.locale} data-state="error" data-refusal={state.code ?? "unknown"}>
              <ProovraSystemState
                context="authenticated"
                presentation="contained"
                kind={refusal.kind}
                testId="org-invite-error"
                title={refusal.title}
                message={refusal.message}
                actions={[
                  ...(refusal.retry
                    ? [{ label: closureCopy.text("Try again"), onClick: () => void accept(), variant: "primary" as const }]
                    : [{ label: closureCopy.text("Go to organizations"), href: "/organizations", variant: "primary" as const }]),
                  { label: closureCopy.text("Return to dashboard"), href: "/home", variant: "secondary" as const },
                ]}
              />
            </div>
          );
        })()}
    </div>
  );
}

/**
 * B-16 — what the accept route's refusal says, by its code
 * (organizations.routes.ts acceptOrgInviteHandler). The page used to answer
 * every refusal with "ask for a new invitation", which is wrong for most of
 * them: a different signed-in address needs a different sign-in, a busy
 * workspace needs a retry, a suspended membership needs an administrator. A
 * response without a code (an older API) falls back to the status wording.
 */
function orgInviteRefusal(
  code: string | undefined,
  status: number,
): {
  title: string;
  message: string;
  kind: "invitation-expired" | "invitation-revoked" | "invitation-invalid";
  retry?: boolean;
} {
  switch (code) {
    case "INVITE_EXPIRED":
      return {
        kind: "invitation-expired",
        title: "This invitation has expired",
        message: "Ask an organization administrator to send a new invitation if you still need access.",
      };
    case "INVITE_REVOKED":
      return {
        kind: "invitation-revoked",
        title: "This invitation was withdrawn",
        message: "Ask an organization administrator if you still need access.",
      };
    case "INVITE_ALREADY_USED":
      return {
        kind: "invitation-invalid",
        title: "This invitation has already been used",
        message: "If you accepted it, open the organization from Organizations. Otherwise ask for a new invitation.",
      };
    case "INVITE_EMAIL_MISMATCH":
      return {
        kind: "invitation-invalid",
        title: "This invitation was sent to a different address",
        message:
          "You are signed in with another account. Sign out, sign in (or create an account) with the address the invitation was sent to, then open the link again. The invitation stays valid.",
      };
    case "ORGANIZATION_NOT_ACCEPTING_MEMBERS":
      return {
        kind: "invitation-invalid",
        title: "This organization isn't accepting members",
        message: "It is archived or suspended. Ask an organization administrator if you still need access.",
      };
    case "MEMBERSHIP_SUSPENDED":
      return {
        kind: "invitation-invalid",
        title: "Your membership in this organization is suspended",
        message: "Ask an organization administrator to reinstate it. A new invitation does not lift a suspension.",
      };
    case "INVITE_SUPERSEDED":
      return {
        kind: "invitation-invalid",
        title: "This invitation is no longer valid",
        message: "It was issued before your access to this organization ended. Ask for a new invitation.",
      };
    // NEW-RG-07-4 / NEW-RG-26-3 (DEC-28) — nothing was granted; the invitation
    // stays pending until an administrator sends it again.
    case "INVITE_INVITER_AUTHORITY_LOST":
      return {
        kind: "invitation-invalid",
        title: "This invitation needs to be sent again",
        message:
          "The person who sent it can no longer grant this access, so nothing was changed. Ask an organization administrator to send the invitation again.",
      };
    case "WORKSPACE_SEAT_CONTENTION":
      return {
        kind: "invitation-invalid",
        title: "Too many people are joining at once",
        message: "Your invitation is still valid. Try again in a moment.",
        retry: true,
      };
    case "INVITE_NOT_FOUND":
      return {
        kind: "invitation-invalid",
        title: "This invitation link isn't available",
        message: "The link may be incorrect. Ask an organization administrator for a new invitation.",
      };
    default:
      return {
        kind: status === 410 ? "invitation-expired" : "invitation-invalid",
        title: "We couldn't accept this invite",
        message:
          status === 410
            ? "This invite is expired, revoked, or already accepted. Ask an organization administrator to send a new one."
            : status === 404
              ? "Invite not found — the link may be incorrect. Ask an organization administrator for a new invitation."
              : "The invite couldn't be accepted. Ask an organization administrator for a new invitation.",
      };
  }
}

/** Offered for acceptance while PENDING, or when the details could not be read (the accept says why it refuses). */
function acceptable(lookup: Lookup): boolean {
  return lookup.phase === "failed" || (lookup.phase === "ready" && lookup.view.state === "PENDING");
}

function InvitationGrants({ lookup }: { lookup: Lookup }) {
  const closureCopy = useClosureCopy();
  const expansionCopy = useExpansionCopy();
  const text = { fontSize: 14, opacity: 0.85 } as const;
  if (lookup.phase === "loading") {
    return (
      <p data-closure-ui={closureCopy.locale} style={text} data-invite-grants="loading" role="status">{expansionCopy.text("Checking what this invitation gives you…")}</p>
    );
  }
  if (lookup.phase === "failed") {
    return (
      <p data-closure-ui={closureCopy.locale} style={text} data-invite-grants="unknown">{expansionCopy.text("We could not load the details of this invitation. Accepting adds you to the organization with the role the inviter chose, and to any workspaces the invitation names, at the role it names.")}</p>
    );
  }
  if (lookup.phase === "unavailable") {
    return (
      <div data-closure-ui={closureCopy.locale} data-invite-grants="unavailable">
        <ProovraSystemState
          context="authenticated"
          presentation="contained"
          kind="invitation-invalid"
          testId="org-invite-unavailable"
          title={expansionCopy.text("This invitation link isn't available")}
          message={closureCopy.text("The link may be incorrect. Ask an organization administrator for a new invitation.")}
          actions={[{ label: closureCopy.text("Return to dashboard"), href: "/home", variant: "primary" }]}
        />
      </div>
    );
  }
  const { view } = lookup;
  if (view.state !== "PENDING" || !view.context) {
    const title =
      view.state === "ACCEPTED"
        ? "This invitation has already been accepted"
        : view.state === "REVOKED"
          ? "This invitation was revoked"
          : view.state === "EXPIRED"
            ? "This invitation has expired"
            : "This organization is not accepting new members right now";
    return (
      <div data-closure-ui={closureCopy.locale} data-invite-grants={view.state.toLowerCase()}>
        <ProovraSystemState
          context="authenticated"
          presentation="contained"
          kind={
            view.state === "REVOKED"
              ? "invitation-revoked"
              : view.state === "EXPIRED"
                ? "invitation-expired"
                : "invitation-invalid"
          }
          testId="org-invite-terminal"
          title={title}
          message={closureCopy.text("Ask an organization administrator to send a new invitation if you still need access.")}
          actions={[{ label: closureCopy.text("Return to dashboard"), href: "/home", variant: "primary" }]}
        />
      </div>
    );
  }
  const ctx = view.context;
  return (
    <div data-closure-ui={closureCopy.locale} data-invite-grants="pending" style={{ display: "grid", gap: 8 }}>
      <p style={text}>{expansionCopy.text("Accepting adds you to ")}<strong>{ctx.organizationName}</strong>{expansionCopy.text(" as an organization")}{" "}
        {expansionCopy.text(orgRoleLabel(ctx.role))}{expansionCopy.text(". Invited address: ")}{ctx.invitedEmailMasked}{expansionCopy.text(".")}</p>
      {ctx.workspaces.length > 0 ? (
        <div>
          <p style={text} id="invite-workspace-grants">{expansionCopy.text("It also gives you access to")}{" "}
            {ctx.workspaces.length === 1 ? expansionCopy.text("this workspace") : expansionCopy.text(`these ${ctx.workspaces.length} workspaces`)}{expansionCopy.text(":")}</p>
          <ul
            aria-labelledby="invite-workspace-grants"
            data-invite-workspace-grants
            style={{ margin: "4px 0 0", paddingLeft: 18, fontSize: 14 }}
          >
            {ctx.workspaces.map((w) => (
              <li key={`${w.workspaceName}:${w.role}`} data-invite-workspace-role={w.role}>
                <strong>{w.workspaceName}</strong>{expansionCopy.text(": ")}{expansionCopy.text(workspaceRoleWords(w.role))}
              </li>
            ))}
          </ul>
          <p style={{ ...text, fontSize: 13 }}>{expansionCopy.text("A workspace with no free seat cannot be granted; you will be told after accepting if that happens.")}</p>
        </div>
      ) : (
        <p style={text} data-invite-workspace-grants="none">{expansionCopy.text("It gives you no workspace access. Evidence, cases and reviewer queues belong to workspaces, and an administrator can add you to one later.")}</p>
      )}
      <OrgInvitationPolicyNotice policy={ctx.policy} />
    </div>
  );
}
