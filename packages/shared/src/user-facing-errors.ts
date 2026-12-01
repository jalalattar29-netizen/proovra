/**
 * USER-FACING ERROR COPY — the ONE dictionary both clients read.
 *
 * A backend code is a fact about what the server refused. This is what the
 * PRODUCT says about it: what happened, whether the person's work is safe, and
 * what they can do next. It lives here, beside the acquisition vocabulary and
 * the legal versions, because the web app and the native app must not answer
 * the same refusal differently.
 *
 * WHY IT MOVED. The web held all of this and the native app held none of it.
 * Native classified by HTTP status alone, so a plan limit, a legal hold, an
 * organization-lifecycle refusal and a real permission problem all read "You
 * don't have access to this.", and every 409 — which is the shape of most
 * product refusals — read "Something went wrong. Please try again." about
 * something retrying could never fix.
 *
 * RULES THIS TABLE KEEPS
 *   * Never a raw backend string, a stack, a SQL fragment or an enum name.
 *   * Never an explanation the server did not establish. Where a refusal is
 *     deliberately opaque (anti-enumeration), the copy stays opaque.
 *   * A sentence a person can act on, or an honest statement that there is
 *     nothing to do.
 *
 * `action` is a WEB route. The native client ignores it and navigates its
 * own way; a field one client does not use is honest, where a second copy of
 * the sentences would not be.
 *
 * Codes are matched case-insensitively by the clients. Anything absent falls
 * through to that client's status buckets, so a novel code can never reach a
 * user as raw text.
 */

export type UserFacingErrorSeverity = "error" | "warning" | "info";

export interface UserFacingError {
  title: string;
  message: string;
  severity: UserFacingErrorSeverity;
  /** Web route label/destination. Native ignores both. */
  actionLabel?: string;
  actionHref?: string;
}

export const USER_FACING_ERRORS: Record<string, UserFacingError> = {
  /**
   * The server refused to mark an operational condition resolved because its
   * own source still reports it as failing.
   *
   * Given its own entry rather than falling through to the generic 409,
   * because the generic message ("something has changed, try again") is wrong
   * here in a way that matters: nothing has changed, retrying will not help,
   * and there are exactly two things the operator can do instead. Saying them
   * is the difference between a refusal and a dead end.
   */
  /**
   * BATCH C — bounded domain refusals. Each was a bare `throw` answering 500
   * and paging critical; each now has a code and a sentence that says what to
   * do instead.
   */
  /**
   * A capture that was never sealed: restoring it from trash (evidence
   * lifecycle) and approving its permanent deletion (MATRIX-M626) are both
   * refused, because an abandoned upload has its own removal schedule.
   */
  EVIDENCE_NOT_SEALED: {
    title: "This upload was never completed",
    message: "This capture was never sealed, so this action isn't available for it. Capture the material again to create a new record.",
    severity: "warning",
  },
  EVIDENCE_RELATIONSHIP_SELF_LINK: {
    title: "Choose a different record",
    message: "A record can't be linked to itself. Enter a different evidence record ID.",
    severity: "warning",
  },
  /**
   * R1-F-01 (free audit 0ea0) — Evidence Request refusals the clients showed
   * as a generic failure (codes from evidence-requests.routes.ts errorToReply).
   */
  TRANSITION_NOT_ALLOWED: {
    title: "That step isn't available",
    message: "This request can't move to that state from where it is now. Reload it to see the steps that are available.",
    severity: "warning",
  },
  INTERNAL_RECIPIENT_REQUIRES_ASSIGNEE: {
    title: "Choose who should respond",
    message: "A request sent to someone in this workspace needs an assignee. Pick a workspace member, then send it again.",
    severity: "warning",
  },
  RESPONSE_ALREADY_REVIEWED: {
    title: "Already reviewed",
    message: "This response already has a decision. Reload the request to see it; a new submission is needed for another review.",
    severity: "info",
  },
  REQUEST_TERMINAL: {
    title: "This request is closed",
    message: "This request has been closed or cancelled, so nothing more can be changed on it.",
    severity: "info",
  },
  STEP_UP_WORKSPACE_REQUIRED: {
    title: "Join a workspace first",
    message:
      "Changing a verified domain needs a step-up confirmation, which is made in a workspace. Join a workspace in this organization, then try again.",
    severity: "warning",
  },
  LEGAL_POLICY_VERSION_NOT_CURRENT: {
    title: "Our policies were updated",
    message:
      "The policy versions on this page are no longer current. Reload the page and review the current versions before accepting.",
    severity: "warning",
  },
  /**
   * A1-06 — every authenticated write is refused (428) until the current
   * terms are accepted; reads, export, closure, cancellation and revocation
   * stay open. The refusal happens before anything is written, so the copy
   * says so. The web step and the native acceptance screen open on it.
   */
  LEGAL_REACCEPT_REQUIRED: {
    title: "Accept the updated terms",
    message:
      "Our terms were updated. Review and accept the current terms to continue — nothing was changed by this request, so you can try again once you have accepted.",
    severity: "warning",
  },
  CERTIFICATION_ALREADY_ATTESTED: {
    title: "Already signed",
    message: "This declaration was signed in the meantime. Reload the declarations; request a new one to sign again.",
    severity: "warning",
  },
  CERTIFICATION_STATEMENT_MISSING: {
    title: "No statement to sign",
    message: "A declaration needs the statement the signer will sign. Write the statement and try again.",
    severity: "warning",
  },
  // AUD-0033 — R-CERT-001.
  ATTESTATION_REVOKE_ATTESTOR_ONLY: {
    title: "Only the signer can revoke this",
    message: "A signed declaration can be revoked only by the person who signed it.",
    severity: "warning",
  },
  // AUD-0045 — a foreign destination and a missing one read alike.
  DESTINATION_NOT_IN_WORKSPACE: {
    title: "Choose one of this workspace's destinations",
    message: "That webhook destination is not one of this workspace's destinations. Choose a destination registered here.",
    severity: "warning",
  },
  CERTIFICATION_STATEMENT_CHANGED: {
    title: "The statement is not the one requested",
    message: "The statement shown is not the one recorded on the request. Reload the declarations and read the statement again before signing.",
    severity: "warning",
  },
  EXPORT_SNAPSHOT_CURSOR_INVALID: {
    title: "The list has changed",
    message: "This page of snapshots no longer matches your filters. Reload the list to start again from the first page.",
    severity: "warning",
  },
  PAYMENTS_UNAVAILABLE: {
    title: "Payments unavailable",
    message:
      "Payments are temporarily unavailable, and nothing was charged. Please try again later, or contact support if this continues.",
    severity: "warning",
  },
  WEBHOOK_ENDPOINT_URL_INVALID: {
    title: "Check the endpoint address",
    message: "The endpoint address must be a public https:// URL.",
    severity: "warning",
  },
  WEBHOOK_ENDPOINT_EVENTS_INVALID: {
    title: "Check the selected events",
    message: "Choose at least one event, and no more than the allowed number, for this endpoint.",
    severity: "warning",
  },
  WEBHOOK_ENDPOINT_EVENT_UNKNOWN: {
    title: "Unknown event",
    message: "One of the selected events is not available for webhooks. Remove it and try again.",
    severity: "warning",
  },
  SCIM_TOKEN_ROTATE_CONFLICT: {
    title: "The token changed",
    message: "This provisioning token was changed while it was being rotated. Refresh the list and try again.",
    severity: "warning",
  },
  CONDITION_STILL_ACTIVE: {
    title: "This condition is still active",
    message:
      "This condition is still active. Complete the remediation or suppress it with a recorded reason.",
    severity: "warning",
  },
  /**
   * The probe could not READ the source, so the server does not know whether
   * the condition is over.
   *
   * A separate entry from the one above, and the separation is the whole
   * point. "Still active" is an assertion; this is an admission, and telling
   * an operator their condition is still failing when the platform simply
   * could not check would be inventing a fact to avoid an awkward sentence.
   *
   * No provider name, no database identifier, no stack. The operator learns
   * exactly two things: nothing was changed, and checking again later is the
   * next step.
   */
  CONDITION_ACTIVITY_UNKNOWN: {
    title: "Condition status could not be verified",
    message:
      "PROOVRA could not confirm that the underlying condition has recovered. No status was changed. Check again after the source becomes available.",
    severity: "warning",
  },
  /**
   * The condition's source declares that nobody may close it directly.
   *
   * Reached only from a stale tab or a direct API call — the queue offers no
   * Resolve control for these — so the message explains the rule rather than
   * suggesting a retry that would be refused identically.
   */
  CONDITION_NOT_DIRECTLY_RESOLVABLE: {
    title: "This condition cannot be resolved here",
    message:
      "This condition is owned by the surface that reported it and closes when that surface recovers. You can still acknowledge it, assign it, or suppress it with a recorded reason.",
    severity: "warning",
  },
  /**
   * PV-OPS-001 — the fourth refusal the resolve path can give. An
   * operator-decided condition whose source requires a written conclusion was
   * posted without one. It used to fall through to the generic 409 sentence,
   * which told the operator to "review your input" without saying what input.
   */
  RESOLUTION_NOTE_REQUIRED: {
    title: "Add a conclusion to resolve this",
    message:
      "Resolving this condition is an operator decision and must record why. Write a short conclusion and resolve again. Nothing was changed.",
    severity: "warning",
  },
  /**
   * A SIGN-IN ATTEMPT FAILED — which is not the same thing as a session
   * expiring, and `UNAUTHORIZED` below says the second one.
   *
   * Both are 401, so before this entry existed a wrong password on the sign-in
   * page fell into the status bucket and told the person their session had
   * expired and they should sign in again. They were signing in. That is the
   * defect this closes.
   *
   * The copy names neither field on purpose. The API answers unknown-email and
   * wrong-password with one identical response so that nobody can use the form
   * to discover which addresses are registered; saying "that email isn't
   * registered" here would hand back exactly what the API refuses to say.
   */
  /**
   * B1-F-004 (free-audit 0ea0) — a Google/Apple sign-in whose VERIFIED address
   * an existing account holds, with this provider not connected to it. Nothing
   * was created. The account is not named (which method it uses stays with the
   * person); the way forward is the step-up "connect" flow on the account they
   * already have, which both clients title "Sign-in methods" under Security.
   */
  EXISTING_ACCOUNT_SIGN_IN_REQUIRED: {
    title: "Sign in to your existing account",
    message:
      "An account already uses this email address, so no new account was created. Sign in to it the way you did before (password, Google or Apple), then connect this sign-in method from Security > Sign-in methods.",
    severity: "info",
  },
  INVALID_CREDENTIALS: {
    title: "Email or password is incorrect",
    message:
      "Check the email address and password and try again. If you have forgotten your password, you can reset it.",
    severity: "warning",
  },
  // PRO-A1-05 — too many wrong second-factor answers on this account: sign-in
  // is paused for a stated window (429 + Retry-After). Nothing was changed.
  MFA_TEMPORARILY_LOCKED: {
    title: "Sign-in is paused for this account",
    message:
      "Too many incorrect verification codes were entered. Wait up to 30 minutes, then sign in again. If this was not you, change your password.",
    severity: "warning",
  },
  UNAUTHORIZED: {
    title: "Please sign in again",
    message: "Your session may have expired. Sign in again to continue — your evidence data has not been changed.",
    severity: "warning",
    actionLabel: "Sign in",
    actionHref: "/login",
  },
  // AUD-0065 — a capture session's window closed: the capture, not the account.
  CAPTURE_WINDOW_EXPIRED: {
    title: "This capture session has ended",
    message:
      "The capture session expired before this upload finished, so it can no longer be added to it. Anything still on this device stays there until you discard it.",
    severity: "warning",
  },
  SESSION_EXPIRED: {
    title: "Your session expired",
    message: "For your security you've been signed out. Sign in again to continue.",
    severity: "warning",
    actionLabel: "Sign in",
    actionHref: "/login",
  },
  /*
   * WORKSPACE INVITATIONS AND MEMBERSHIP (members audit INV-02 / ROLE-04).
   * Every refusal on Members & Access read "Please review your input"; each now
   * says what happened and what to do. Lower-case engine codes are matched
   * case-insensitively. "Team" never names a Workspace here.
   */
  WORKSPACE_INVITES_NOT_INCLUDED: {
    title: "Your plan doesn't include inviting members",
    message: "Upgrade to Pro or Team to invite people into this workspace.",
    severity: "info",
    actionLabel: "See plans",
    actionHref: "/pricing",
  },
  WORKSPACE_MEMBERS_NOT_INCLUDED: {
    title: "Your plan doesn't include additional members",
    message: "Upgrade to Pro or Team to add people to this workspace.",
    severity: "info",
    actionLabel: "See plans",
    actionHref: "/pricing",
  },
  WORKSPACE_INVITE_LIMIT_REACHED: {
    title: "Too many pending invitations",
    message: "Revoke or wait for some pending invitations before sending more.",
    severity: "warning",
  },
  WORKSPACE_INVITE_RATE_LIMIT_REACHED: {
    title: "Invitation limit for today reached",
    message: "This workspace has sent as many invitations as it can today. Try again tomorrow.",
    severity: "warning",
  },
  INVITE_RESEND_LIMIT_REACHED: {
    title: "This invitation was resent recently",
    message: "An invitation can be resent a few times a day. Try again later.",
    severity: "warning",
  },
  INVITE_ALREADY_PENDING: {
    title: "An invitation is already pending",
    message: "That address already has a pending invitation. Resend it instead of creating a new one.",
    severity: "info",
  },
  ALREADY_WORKSPACE_MEMBER: {
    title: "Already a member",
    message: "That person is already a member of this workspace.",
    severity: "info",
  },
  VERIFICATION_LINK_LIFETIME_INVALID: {
    title: "Choose up to 30 days",
    message: "A reviewer share lasts at most 30 days. Renew it later if it is still needed.",
    severity: "info",
  },
  ORGANIZATION_IDENTITY_ADMIN_REQUIRED: {
    title: "Organization identity settings",
    message: "SSO and directory provisioning belong to the organization. An organization owner, admin or security admin can change them.",
    severity: "warning",
  },
  SCIM_GROUP_PROJECTION_EXISTS: {
    title: "Already projected",
    message: "This directory group already applies to that workspace.",
    severity: "info",
  },
  SCIM_GROUP_PROJECTION_WORKSPACE_NOT_ELIGIBLE: {
    title: "Workspace not available",
    message: "A directory group can only apply to an open workspace of this organization.",
    severity: "warning",
  },
  SCIM_GROUP_PROJECTION_NO_DIRECTORY: {
    title: "No active directory connection",
    message: "Create or restore a SCIM provisioning token for this organization before applying a group to another workspace.",
    severity: "warning",
  },
  DELEGATED_ADMIN_TIERS_RETIRED: {
    title: "Delegated administration has moved",
    message: "Delegated administration is now managed per member in Security Center. Past grants are kept in the audit history.",
    severity: "info",
  },
  EVIDENCE_TOO_LARGE: {
    title: "This evidence is too large",
    message: "It is larger than a single record can hold, so it was not sealed. Split it into smaller records, or contact your workspace admin.",
    severity: "warning",
  },
  // PRO-051 — an upload URL is issued only for a stated size.
  UPLOAD_SIZE_REQUIRED: {
    title: "This upload could not start",
    message: "The app did not say how large the file is, so no upload was started. Update the app or try again from the web.",
    severity: "warning",
  },
  // PRO-054 — an archived draft accepts no upload and cannot be finished.
  EVIDENCE_NOT_WRITABLE: {
    title: "This record is no longer open",
    message: "It was archived, deleted or locked, so nothing more can be added to it. Restore it first, or start a new record.",
    severity: "warning",
  },
  external_review_originals_not_released: {
    title: "Original files are not shared with reviewers",
    message: "An external reviewer receives the disclosure package, not the original files. Remove that option and try again.",
    severity: "warning",
  },
  PUBLIC_VERIFY_BLOCKED_BY_POLICY: {
    title: "Blocked by workspace policy",
    message:
      "This workspace's policy does not allow this record to be shared outside the workspace now (for example, it must be approved first). Nothing was shared. A workspace admin can review the policy.",
    severity: "warning",
  },
  ORIGINAL_DOWNLOAD_BLOCKED_BY_POLICY: {
    title: "Original files are not released here",
    message:
      "This workspace's policy, or your role, does not allow the original files to leave. Nothing was shared. You can share without the original files, or ask a workspace admin.",
    severity: "warning",
  },
  VERIFICATION_LINK_NOT_RENEWABLE: {
    title: "This share can't be renewed",
    message: "A revoked or replaced share stays ended. Create a new share instead.",
    severity: "warning",
  },
  EXTERNAL_REVIEW_GRANT_NOT_FOUND: {
    title: "Invitation not found",
    message: "This external review invitation no longer exists.",
    severity: "warning",
  },
  EXTERNAL_REVIEW_GRANT_LIFETIME_INVALID: {
    title: "Choose up to 30 days",
    message: "An external review invitation lasts at most 30 days at a time.",
    severity: "info",
  },
  EXTERNAL_REVIEW_GRANT_NOT_RENEWABLE: {
    title: "This invitation can't be renewed",
    message: "Only an invitation that is still open can be renewed. Issue a new one instead.",
    severity: "warning",
  },
  // PRO-R1-03 — an SSO request for an outside reviewer is refused, never issued as a plain link.
  EXTERNAL_REVIEW_SSO_NOT_SUPPORTED: {
    title: "SSO isn't available for external review",
    message:
      "Outside reviewers sign in with the emailed link, and the emailed code when required. Remove the SSO settings and send the invitation again.",
    severity: "warning",
  },
  INVITE_PENDING_WITH_DIFFERENT_ROLE: {
    title: "An invitation is already pending",
    message:
      "This address already has a pending invitation with a different role. Revoke it and invite again to change the role.",
    severity: "info",
  },
  INVITE_RESEND_LIMIT: {
    title: "Resent too often",
    message:
      "This invitation was already resent several times today. Try again tomorrow, or revoke it and send a new one.",
    severity: "warning",
  },
  INVITE_NOT_FOUND: {
    title: "Invitation not found",
    message: "This invitation doesn't exist any more. Ask for a new one.",
    severity: "warning",
  },
  INVITE_EXPIRED: {
    title: "This invitation has expired",
    message: "Ask the workspace administrator to send a new invitation.",
    severity: "warning",
  },
  INVITE_REVOKED: {
    title: "This invitation was withdrawn",
    message: "Ask the workspace administrator if you still need access.",
    severity: "warning",
  },
  INVITE_ALREADY_USED: {
    title: "This invitation has already been used",
    message: "Sign in to open the workspace, or ask for a new invitation.",
    severity: "info",
  },
  INVITE_EMAIL_MISMATCH: {
    title: "Signed in with a different address",
    message: "Sign in with the address this invitation was sent to.",
    severity: "warning",
  },
  INVITE_SUPERSEDED: {
    title: "This invitation is no longer valid",
    message: "It was issued before your access to this workspace ended. Ask for a new invitation.",
    severity: "warning",
  },
  // NEW-RG-07-4 / NEW-RG-26-3 (DEC-28).
  INVITE_INVITER_AUTHORITY_LOST: {
    title: "This invitation needs to be sent again",
    message: "The person who sent it can no longer grant this access. Ask an owner or administrator to send it again.",
    severity: "warning",
  },
  MEMBERSHIP_SUSPENDED: {
    title: "Your membership is suspended",
    message: "Ask a workspace administrator to reinstate your membership.",
    severity: "warning",
  },
  WORKSPACE_NOT_ACCEPTING_MEMBERS: {
    title: "This workspace isn't accepting members",
    message: "It is closed or its organization is suspended.",
    severity: "warning",
  },
  // Free audit B-16 — an organization invitation accepted while the organization is archived or suspended.
  ORGANIZATION_NOT_ACCEPTING_MEMBERS: {
    title: "This organization isn't accepting members",
    message: "It is archived or suspended. Ask an organization administrator if you still need access.",
    severity: "warning",
  },
  COLLABORATION_TEAM_NOT_FOUND: {
    title: "Team not found",
    message: "That Collaboration Team could not be found in this workspace.",
    severity: "warning",
  },
  CASE_TEAM_ACCESS_NOT_FOUND: {
    title: "Already removed",
    message: "That team does not have access to this case. Refresh to see the current access list.",
    severity: "info",
  },
  RETENTION_POLICY_GOVERNED: {
    title: "Retention is managed under Governance",
    message: "Change how long records are kept under Governance → Retention.",
    severity: "info",
  },
  RANK_INSUFFICIENT: {
    title: "You can't change this member",
    message: "Administrators manage members and viewers. Only the workspace owner can change another administrator.",
    severity: "warning",
  },
  OWNER_CANNOT_LEAVE: {
    title: "The owner can't leave",
    message: "A Personal Workspace closes with its account. For another workspace, transfer ownership first.",
    severity: "info",
  },
  LAST_ADMINISTRATOR_PROTECTED: {
    title: "This would leave no administrator",
    message: "Make another member an administrator first.",
    severity: "warning",
  },
  SELF_ACTION_FORBIDDEN: {
    title: "You can't do this to your own membership",
    message: "Ask another administrator, or use Leave workspace.",
    severity: "info",
  },
  MEMBER_OWNER_IMMUTABLE: {
    title: "The owner can't be changed here",
    message: "The workspace owner can't be suspended, removed or demoted from Members & Access.",
    severity: "info",
  },
  ROLE_TRANSITION_TO_OWNER_FORBIDDEN: {
    title: "Ownership isn't a role",
    message: "Ownership moves through the workspace's ownership transfer, not a role change.",
    severity: "info",
  },
  INVALID_STATUS_TRANSITION: {
    title: "That change isn't possible from the current state",
    message: "Reload to see the member's current status.",
    severity: "warning",
  },
  MANAGED_IDENTITY_READONLY: {
    title: "Managed by your directory",
    message: "This person is provisioned by your identity provider. Change them there — a change made here would be reverted.",
    severity: "info",
  },
  IDENTITY_MODE_UNAVAILABLE: {
    title: "Couldn't check how this identity is managed",
    message: "Nothing was changed. Try again shortly.",
    severity: "warning",
  },
  /*
   * WORKSPACE LIFECYCLE (members audit LIFE-01/02/07). No Workspace kind has a
   * self-service hard delete; each refusal names the path that does end the
   * Workspace. "Team" never names a Workspace here.
   */
  WORKSPACE_KIND_NOT_DELETABLE: {
    title: "This workspace can't be deleted",
    message:
      "A Personal Workspace closes only when you close your account, and an Organization Workspace ends only through your organization's offboarding. Your evidence has not been changed.",
    severity: "info",
  },
  WORKSPACE_CLOSURE_REQUIRED: {
    title: "Workspaces are closed, not deleted",
    message:
      "Request a closure instead: it archives access after a cancellation window. Evidence stays governed by retention and legal-hold rules.",
    severity: "info",
  },
  WORKSPACE_KIND_NOT_CLOSABLE: {
    title: "This workspace doesn't close on its own",
    message:
      "A Personal Workspace closes only when you close your account (Settings → Privacy → Close account). An Organization Workspace ends through your organization's offboarding.",
    severity: "info",
  },
  WORKSPACE_OWNER_REQUIRED: {
    title: "Only the workspace owner can do this",
    message: "Ask the workspace owner to make this change.",
    severity: "warning",
  },
  FORBIDDEN: {
    title: "You don't have access to this area",
    message: "This workspace or feature may require additional permissions. Ask a workspace admin for access, or return to the dashboard.",
    severity: "warning",
  },
  ACCESS_DENIED: {
    title: "You don't have access to this area",
    message: "This workspace or feature may require additional permissions. Ask a workspace admin for access, or return to the dashboard.",
    severity: "warning",
  },
  NOT_FOUND: {
    title: "We couldn't find that",
    message: "This is not available. It may have moved, or your role may not include it.",
    severity: "info",
  },
  /*
   * The legal corpus is PUBLIC, so this is not anti-enumeration: every slug it
   * serves is linked from the marketing site and the app. A 404 means exactly
   * what it says, and the recovery — follow a current link — is something only
   * this sentence can tell the reader.
   */
  LEGAL_DOCUMENT_NOT_FOUND: {
    title: "That document is not available",
    message:
      "This link may be out of date. Open the legal pages from the app or the website to reach the current version.",
    severity: "info",
  },
  RATE_LIMITED: {
    title: "Too many requests",
    message: "Please wait a moment and try again.",
    severity: "warning",
  },
  // F-08 (Free-user audit of 4d9b78963) — the API overload gate (503 + Retry-After):
  // the request was refused before any work, so nothing changed.
  SERVER_BUSY: {
    title: "PROOVRA is busy",
    message: "The service is handling a lot of requests right now. Nothing was changed — please try again in a moment.",
    severity: "warning",
  },
  // B1-F-006 (Free-user audit 0ea0) — sign-in could not confirm the account's
  // second-factor requirement, so it signed nobody in (fail closed).
  SECURITY_CONTEXT_UNAVAILABLE: {
    title: "We couldn't confirm your sign-in security",
    message: "Nothing was signed in. Please try again in a moment.",
    severity: "warning",
  },
  EMAIL_NOT_VERIFIED: {
    title: "Verify your email address",
    message: "Please verify your email address before continuing. Check your inbox for the activation link.",
    severity: "info",
  },
  TEAM_PLAN_REQUIRED: {
    title: "Teams aren't included in your plan",
    message: "Collaboration Teams are available on Pro, Team, and Enterprise plans.",
    severity: "warning",
    actionLabel: "View billing",
    actionHref: "/billing",
  },
  TEAM_LIMIT_REACHED: {
    title: "Team limit reached",
    message: "Your plan's Collaboration Team limit has been reached. Upgrade to create another Collaboration Team.",
    severity: "warning",
    actionLabel: "View billing",
    actionHref: "/billing",
  },
  /*
   * F-15 / A2-11 — the packaging ceiling INTEGRATION_API_KEYS_MAX refused a NEW
   * key (POST /v1/integrations/api-keys answers 429 `api_key_limit_reached`;
   * clients match codes case-insensitively). It is a plan allowance, not a rate
   * limit, so the 429 bucket's "try again later" was false. Plans whose Pricing
   * says API access is "Not included" allow 0; existing keys keep working.
   */
  API_KEY_LIMIT_REACHED: {
    title: "No more API keys on this plan",
    message:
      "Your plan does not allow another API key for this workspace. Keys you already have keep working. To add one, upgrade your plan — or, if your plan includes keys, revoke one you no longer use.",
    severity: "warning",
    actionLabel: "View billing",
    actionHref: "/billing",
  },
  /*
   * A COLLABORATION TEAM'S LIFECYCLE REFUSAL.
   *
   * Every member, work, invitation, comment, guest and access-review mutation
   * on an archived team answers 409 with this code. The reason is always the
   * same sentence, so it is written here rather than trusted from the wire —
   * and it says what to DO, because "archived" alone leaves the operator
   * looking for a control they cannot find.
   */
  /** Members re-audit CT-12 — only workspace members join a group. */
  COLLABORATION_MEMBER_NOT_IN_WORKSPACE: {
    title: "Not a member of this workspace",
    message: "Only active members of this workspace can be added to a Collaboration Team. Invite them to the workspace first.",
    severity: "warning",
  },
  /** Members re-audit CT-06 / REV-04 — who may hold a group task. */
  TASK_ASSIGNEE_NOT_ELIGIBLE: {
    title: "Can't assign this task",
    message: "That person can't take on this work here. Choose an active member of this Collaboration Team who can.",
    severity: "warning",
  },
  TASK_ASSIGNEE_NO_RECORD_ACCESS: {
    title: "They can't open this record",
    message: "That person doesn't have access to this record. Give them access first, or choose someone who has it.",
    severity: "warning",
  },
  /** Members re-audit (second round) — unlinking from a restricted case is a manager's act. */
  CASE_RESTRICTED_UNLINK_MANAGER_REQUIRED: {
    title: "Only a case manager can remove this record",
    message: "This case is restricted. Removing a record from it can open the record to the whole workspace, so only the case owner or a workspace admin on the case can do it.",
    severity: "warning",
  },
  /** Members re-audit N-8 — a legacy row an operator must review before it can change. */
  LEGACY_RECORD_NEEDS_REVIEW: {
    title: "This record needs review",
    message: "It holds a value from an earlier version. An administrator needs to review it before it can be changed.",
    severity: "warning",
  },
  /** Members re-audit B11 — an assignee the one assignee authority refuses. */
  ASSIGNEE_NOT_ELIGIBLE: {
    title: "Choose someone else",
    message: "That person can't take on this work here. Choose an active member who can open this record.",
    severity: "warning",
  },
  /** Members re-audit ACC-06 — a held case's hold record outlives it. */
  CASE_HOLD_HISTORY_KEPT: {
    title: "This case can't be deleted",
    message: "It was under a legal hold, and the hold's record is kept. Close the case instead.",
    severity: "warning",
  },
  /** Members re-audit AUD-05 — a case already belongs to a workspace. */
  CASE_ALREADY_IN_WORKSPACE: {
    title: "Case is already in a workspace",
    message: "This case already belongs to a workspace, so it can't be added here.",
    severity: "warning",
  },
  COLLABORATION_TEAM_ARCHIVED: {
    title: "This Collaboration Team is archived",
    message: "Restore this Collaboration Team before making changes. Its history stays available either way.",
    severity: "warning",
  },
  // 2026-10-28 — Archive Collaboration Team, Restore and Lead recovery.
  ARCHIVE_CONFIRMATION_MISMATCH: {
    title: "Name doesn't match",
    message: "Type the Collaboration Team's exact name to archive it.",
    severity: "warning",
  },
  WORKSPACE_NOT_ACTIVE: {
    title: "Workspace is closed",
    message: "This workspace is closed, so its Collaboration Teams can't be restored.",
    severity: "warning",
  },
  ORGANIZATION_NOT_ACTIVE: {
    title: "Organization isn't active",
    message: "This organization isn't active, so its Collaboration Teams can't be restored.",
    severity: "warning",
  },
  LEAD_PRESENT: {
    title: "This team already has a lead",
    message: "Ask the team's lead to change its leadership.",
    severity: "info",
  },
  LEAD_RECOVERY_OWNER_ONLY: {
    title: "Only the workspace owner can do this",
    message: "Only the workspace owner can appoint a lead for a team that has none.",
    severity: "warning",
  },
  LEAD_RECOVERY_TARGET_NOT_MEMBER: {
    title: "Choose a team member",
    message: "Choose a current member of this Collaboration Team, or appoint yourself.",
    severity: "warning",
  },
  // Members ledger C9 — reinstatement refusals said "something went wrong".
  WORKSPACE_SEAT_LIMIT_REACHED: {
    title: "No seat available",
    message: "This workspace has used every seat its plan or contract includes. Free a seat, or upgrade, before reinstating this person.",
    severity: "warning",
    actionLabel: "View billing",
    actionHref: "/billing",
  },
  COLLABORATION_TEAM_CAPACITY_REACHED: {
    title: "A Collaboration Team is full",
    message: "This person belongs to a Collaboration Team that is now at its member limit. Make room in that team, or upgrade, before reinstating them.",
    severity: "warning",
    actionLabel: "View billing",
    actionHref: "/billing",
  },
  STEP_UP_METHOD_MISMATCH: {
    title: "Use the method you started with",
    message: "This confirmation is completed with a different method. Start again, or choose another method.",
    severity: "warning",
  },
  TEAM_MEMBER_LIMIT_REACHED: {
    title: "This Collaboration Team is full",
    message: "This Collaboration Team has reached its member limit on your plan. Remove someone from it, or upgrade to add more.",
    severity: "warning",
    actionLabel: "View billing",
    actionHref: "/billing",
  },
  TEAM_INVITE_LIMIT_REACHED: {
    title: "Invite limit reached",
    message: "This Team has reached its invitation limit for now. Revoke a pending invite, wait for the window to reset, or upgrade your plan.",
    severity: "warning",
    actionLabel: "View billing",
    actionHref: "/billing",
  },
  TEAM_INVITES_NOT_INCLUDED: {
    title: "Collaboration Teams aren't included in the current plan",
    message: "The workspace owner's current plan doesn't include Collaboration Teams, so members can't be added, reinstated or invited. Existing groups stay readable; upgrading restores this.",
    severity: "warning",
    actionLabel: "View billing",
    actionHref: "/billing",
  },
  SUBSCRIPTION_INACTIVE: {
    title: "Subscription inactive",
    message: "Your subscription is not currently active. Update billing to manage Teams.",
    severity: "warning",
    actionLabel: "View billing",
    actionHref: "/billing",
  },
  /**
   * PRO-PWXZ-01 — the shared workspace's subscription lifecycle forbids new
   * paid work (402 from assertCommercialLifecycleAllowsPaidMutation). Clients
   * that did not name it (the extension) said "Nothing was saved. Please try
   * again" with a Retry that could only fail.
   */
  COMMERCIAL_LIFECYCLE_RESTRICTED: {
    title: "Billing needs attention",
    message:
      "This workspace's subscription does not allow new records right now (for example, a payment is overdue). Existing records remain available — manage billing in PROOVRA or ask the workspace owner.",
    severity: "warning",
    actionLabel: "View billing",
    actionHref: "/billing",
  },
  /**
   * THE RECORD ALLOWANCE, AS THE ACCOUNT HOLDER SEES IT.
   *
   * `assertWorkspaceAllowsEvidenceCreation` refuses a new evidence record
   * with one of these three codes and a 409 — the most ordinary commercial
   * outcome the product has. None of them was mapped, so all three fell to
   * the 400-bucket default: "We couldn't complete that action. Please review
   * your input and try again." There is nothing to review. The input was
   * fine, the plan is full, and the one sentence that would have said so was
   * on the wire the whole time.
   *
   * Three entries rather than one alias, because the audiences differ by a
   * word that matters: FREE has a published number worth repeating, PRO is
   * "your current plan", and TEAM's is a rolling 30-day window, so "reached
   * your limit" without "this month" would read as permanent.
   *
   * Every one of them keeps the reassurance. A person who has just been told
   * they cannot add evidence needs to know that what they already recorded is
   * safe before they need to know what to buy.
   */
  /**
   * PRO-078 — the authenticated upload now names this refusal (it sent only
   * "File validation blocked"). Nothing from the file was stored.
   */
  FILE_VALIDATION_BLOCKED: {
    title: "This file can't be recorded",
    message:
      "PROOVRA does not record this kind of file, such as a program or a file whose name disguises its type. Nothing from it was stored. Remove it and add the original document, image, audio or video instead.",
    severity: "warning",
  },
  EVIDENCE_RECORD_LIMIT_REACHED: {
    title: "Evidence record limit reached",
    message:
      "Your plan includes a set number of evidence records and this workspace has used them all. Your existing records remain available — buy evidence credits or upgrade to add more.",
    severity: "warning",
    actionLabel: "View plans",
    actionHref: "/billing",
  },
  /**
   * PRO-078 — the copy stays true when the slots are held by uploads that were
   * never finished, not only by sealed records: those hold a slot while they
   * are live, and give it back when finished, released, or 24 hours after
   * they were last touched. "Deleting a record does not restore a slot" is
   * about sealed records (owner decision 2026-10-14) and stays.
   *
   * F-27d (Free audit) — no number. This copy is keyed by code alone and
   * cannot know the allowance it is about: the catalog value
   * (`PLAN_CAPABILITIES.FREE.maxEvidenceRecords`) is not the effective cap of
   * an account whose cap was frozen at a downgrade, and a hard-coded "3"
   * outlives a catalog change. The server's refusal states the resolved cap.
   */
  FREE_LIMIT_REACHED: {
    title: "Free record limit reached",
    message:
      "Every evidence record the Free plan includes is in use; each one keeps its report, verification package and verification page. Deleting a record does not restore a slot. An upload that was started but never finished also holds a slot, until it is finished or released and for at most 24 hours after it was last touched. Your existing records remain available — buy evidence credits or upgrade to add more.",
    severity: "warning",
    actionLabel: "View plans",
    actionHref: "/billing",
  },
  /**
   * ET-COM-04 — a LAPSED paid plan. A lapse is not a lockout: the account
   * falls back to the Free allowance and its credits. This is the refusal when
   * both are used up, and it says why the allowance is the Free one.
   */
  PLAN_LAPSED_ALLOWANCE_EXHAUSTED: {
    title: "Plan lapsed — Free allowance used up",
    message:
      "Your paid plan has lapsed, so the Free allowance applies and it is used up. Your existing records remain available — renew your plan or use an evidence credit to add more.",
    severity: "warning",
    actionLabel: "Open billing",
    actionHref: "/billing",
  },
  EVIDENCE_RECORD_MONTHLY_LIMIT_REACHED: {
    title: "Monthly record limit reached",
    message:
      "This workspace has used every evidence record its plan includes for the last 30 days. Your existing records remain available — buy evidence credits or upgrade to add more.",
    severity: "warning",
    actionLabel: "View plans",
    actionHref: "/billing",
  },
  /**
   * The wallet is empty on an account whose plan grants no free allowance at
   * all. A 402, and a different sentence from the three above: there is no
   * included allowance to have exhausted, so "you have reached your plan's
   * limit" would describe a limit the customer never had.
   */
  INSUFFICIENT_EVIDENCE_CREDITS: {
    title: "No evidence credits left",
    message:
      "Recording new evidence on this account uses credits, and there are none left. Your existing records remain available — buy more credits to continue.",
    severity: "warning",
    actionLabel: "Buy credits",
    actionHref: "/billing",
  },
  /**
   * F-09 / F-03 (Free-user audit 2026-11-13) — Capture refusals that used to
   * fall to "Please review your input and try again". Each says what happened
   * and the one thing to do; staged materials are kept in every case.
   */
  EVIDENCE_RESERVATION_EXPIRED: {
    title: "This capture expired",
    message:
      "The record reserved for this capture was not finished within 24 hours, so it was not sealed. Your staged materials are kept — choose Finish & Sign again to start a new record.",
    severity: "warning",
  },
  CAPTURE_ALREADY_FINISHED: {
    title: "This capture was already sealed",
    message:
      "An earlier Finish & Sign of this capture completed first, so its record is sealed with the files it started with. Your staged materials are kept — open Evidence to see the sealed record, or start a new capture for the changed files.",
    severity: "warning",
  },
  PART_INDEX_TAKEN: {
    title: "Staged files changed",
    message:
      "The files staged now are not the ones this record was started with, so nothing was uploaded into it. Your staged materials are kept — choose Finish & Sign again to continue with the current files.",
    severity: "warning",
  },
  PART_DIGEST_MISMATCH: {
    title: "A file changed after it was staged",
    message:
      "A stored file is not the file that was staged for it, so nothing was sealed. Remove that file, add it again, and choose Finish & Sign again.",
    severity: "warning",
  },
  /**
   * F-04 (Free-user audit of 4d9b78963) — the seal is signed and timestamped
   * between two short transactions; when the record's stored files changed in
   * between (twice), the completion answers 409 with nothing sealed or charged.
   */
  EVIDENCE_COMPLETION_INPUTS_CHANGED: {
    title: "Files changed while sealing",
    message:
      "The files of this record changed while it was being sealed, so nothing was sealed and nothing was charged. Your materials are kept — choose Finish again.",
    severity: "warning",
  },
  STORAGE_LIMIT_REACHED: {
    title: "Storage limit reached",
    message: "Add storage or upgrade your plan to keep preserving evidence. Your existing records remain available.",
    severity: "warning",
    actionLabel: "View plans",
    actionHref: "/billing",
  },
  ENTERPRISE_CONTRACT_REQUIRED: {
    title: "Contract configuration needed",
    message: "This organization's contract does not configure this yet. Ask your organization administrator to complete the contract.",
    severity: "warning",
  },
  LEAD_PROTECTED: {
    title: "Lead protected",
    message: "Only a lead of this team or the workspace owner can change a lead's role or membership.",
    severity: "warning",
  },
  REVIEW_ASSIGNEE_NOT_PLACED: {
    title: "Place them in a team first",
    message: "That person isn't in a Collaboration Team yet. Place them in a team before assigning them work.",
    severity: "info",
  },
  ASSIGNEE_NOT_PLACED: {
    title: "Place them in a team first",
    message: "That person isn't in a Collaboration Team yet. Place them in a team before assigning them work.",
    severity: "info",
  },
  REVIEW_ASSIGNEE_NOT_ELIGIBLE: {
    title: "Choose another reviewer",
    message: "That person cannot be assigned this review. Choose an active reviewer who can open this record.",
    severity: "warning",
  },
  ASSIGNMENT_TRANSITION_INVALID: {
    title: "Task already moved on",
    message: "This task cannot move to that state from where it is now. Refresh to see its current state.",
    severity: "warning",
  },
  ENTITLEMENT_REQUIRED: {
    title: "This action isn't available on your plan",
    message: "This capability requires a higher plan or additional permissions. Review plans or ask an admin.",
    severity: "warning",
    actionLabel: "View plans",
    actionHref: "/billing",
  },
  /**
   * The canonical zod rejection from the API's global error handler. It ships a
   * bounded `fields[]` array, which `fieldErrorsFromApiError` unpacks for
   * inline placement; this copy is what a surface shows when it has nowhere to
   * put a per-field message.
   */
  INVALID_INPUT: {
    title: "Please check the highlighted fields",
    message: "Some details need attention before we can continue.",
    severity: "warning",
  },
  VALIDATION_ERROR: {
    title: "Please check the highlighted fields",
    message: "Some details need attention before we can continue.",
    severity: "warning",
  },
  /*
   * The same answer under the other names the API uses for a rejected input.
   * They are aliases, not distinctions, and each was previously answered by
   * the 400 bucket with wording that read like a server fault.
   */
  INVALID_REQUEST: {
    title: "Please check the highlighted fields",
    message: "Some details need attention before we can continue.",
    severity: "warning",
  },
  INVALID_BODY: {
    title: "Please check the highlighted fields",
    message: "Some details need attention before we can continue.",
    severity: "warning",
  },
  INVALID_QUERY: {
    title: "That search couldn't be run",
    message: "Adjust the filters or the search term and try again.",
    severity: "warning",
  },
  INVALID_IDENTIFIER: {
    title: "That reference isn't valid",
    message:
      "The link or identifier is malformed. Open the item from the list rather than from a copied address.",
    severity: "warning",
  },
  INVALID_ORG_ID: {
    title: "That organization reference isn't valid",
    message: "Open the organization from your workspace switcher and try again.",
    severity: "warning",
  },
  INVALID_WORKSPACE_ID: {
    title: "That workspace reference isn't valid",
    message: "Open the workspace from your workspace switcher and try again.",
    severity: "warning",
  },
  /*
   * ---------------------------------------------------------------------
   * BOUNDED DOMAIN REFUSALS
   *
   * Every entry below is a decision the server made deliberately and can
   * explain. Each was previously answered by an HTTP-status bucket — "please
   * review your input and try again" for a record that is simply not finalized
   * yet, which is neither true nor actionable. The copy is derived from the
   * server's semantics; none of it repeats the server's own string, and none
   * of it names a provider, a key, a table or a seed script.
   * ---------------------------------------------------------------------
   */
  INSUFFICIENT_CREDITS: {
    title: "Not enough credits",
    message:
      "This action needs more credits than your workspace has left. Add credits or upgrade to continue — nothing was charged.",
    severity: "warning",
    actionLabel: "View billing",
    actionHref: "/billing",
  },
  EVIDENCE_LOCKED: {
    title: "This record is locked",
    message:
      "The record has been sealed and can no longer be edited. You can still view, verify and export it.",
    severity: "info",
  },
  // ET-PKG-07 — a public verification link that was issued and no longer
  // works. Shown on the public Verify page to whoever holds the old link.
  // THREE PRODUCT DECISIONS (owner decisions 2026-10-14) — the canonical
  // verification page's truthful states, the FREE regeneration rule and the
  // retention archive.
  VERIFICATION_RECORD_PURGED: {
    title: "This record was permanently deleted",
    message:
      "The record was permanently deleted after its retention ended. Its verification page remains as a minimal record that it existed.",
    severity: "info",
  },
  VERIFICATION_RECORD_WITHDRAWN: {
    title: "This verification page was withdrawn",
    message:
      "The page was withdrawn following a legal, privacy or security action. Its reference is preserved and never points to another record.",
    severity: "warning",
  },
  VERIFICATION_RECORD_TEMPORARILY_UNAVAILABLE: {
    title: "Verification is temporarily unavailable",
    message:
      "This verification page is temporarily unavailable. Try again later.",
    severity: "warning",
  },
  VERIFICATION_RECORD_RETAINED: {
    title: "This record is retained",
    message:
      "The record's owner removed it from active use. It remains preserved under its retention protection.",
    severity: "info",
  },
  // AUD-48 (2026-10-20) — a real record with no recorded seal yet.
  VERIFICATION_RECORD_NOT_SEALED: {
    title: "This record is not sealed",
    message:
      "This record has no recorded seal (content digest and signature), so there is nothing PROOVRA can verify on this page yet.",
    severity: "info",
  },
  NEW_VERSION_NO_MATERIAL_CHANGE: {
    title: "The report is already current",
    message:
      // B5B-F-401 (free audit 0ea0) — only the independent Bitcoin verification
      // of the timestamp issues a version on its own; other facts (a timestamp
      // token validated later, custody, an integrity re-check) make an updated
      // version AVAILABLE, they do not issue one.
      "An updated version becomes available when a new verification fact is recorded for this record. Only an independent Bitcoin verification of its timestamp issues one automatically.",
    severity: "info",
  },
  EVIDENCE_NOT_IN_RETENTION_ARCHIVE: {
    title: "This record is not in the retention archive",
    message:
      "There is nothing to restore from the retention archive for this record.",
    severity: "warning",
  },
  ARCHIVE_RESTORE_NOT_PERMITTED: {
    title: "You can't restore this record",
    message:
      "Restoring a record from the retention archive needs an owner or administrator. Ask a workspace admin.",
    severity: "warning",
  },
  ARCHIVE_VIEW_NOT_PERMITTED: {
    title: "You can't view the retention archive",
    message:
      "Viewing the retention archive needs an owner or administrator. Ask a workspace admin.",
    severity: "warning",
  },
  VERIFICATION_WITHDRAWAL_NOT_PERMITTED: {
    title: "You can't change this verification page",
    message:
      "Withdrawing or reinstating a verification page needs an owner or administrator. Ask a workspace admin.",
    severity: "warning",
  },
  NOT_PERMITTED: {
    title: "You don't have access to this",
    message:
      "Your role does not allow this action on this record. Ask a workspace admin.",
    severity: "warning",
  },
  VERIFICATION_LINK_REVOKED: {
    title: "This verification link was withdrawn",
    message:
      "The record's owner withdrew this link. Ask them for a new verification link.",
    severity: "warning",
  },
  VERIFICATION_LINK_EXPIRED: {
    title: "This verification link has expired",
    message: "Ask the record's owner for a new verification link.",
    severity: "warning",
  },
  VERIFICATION_LINK_EXHAUSTED: {
    title: "This verification link has reached its use limit",
    message: "Ask the record's owner for a new verification link.",
    severity: "warning",
  },
  VERIFICATION_LINKS_NOT_PERMITTED: {
    title: "You can't manage this record's public links",
    message:
      "You can view this record, but creating, revoking or replacing its public verification links needs a role with the publish permission. Ask a workspace admin.",
    severity: "warning",
  },
  VERIFICATION_LINK_LIMIT_REACHED: {
    title: "This record has the maximum number of active links",
    message: "Revoke a link that is no longer needed, then create the new one.",
    severity: "warning",
  },
  VERIFICATION_LINK_NOT_ACTIVE: {
    title: "This link no longer works",
    message: "It has been revoked, has expired or has reached its use limit. Create a new link instead.",
    severity: "warning",
  },
  VERIFICATION_LINK_NOT_FOUND: {
    title: "That link isn't on this record",
    message: "It may already have been replaced. Refresh the list of links and try again.",
    severity: "warning",
  },
  LEGACY_LINK_NOT_ACTIVE: {
    title: "This record has no older-style link to end",
    message: "Its record-ID link has already ended. Only the links listed here can open its verification page.",
    severity: "info",
  },
  PUBLICATION_NOT_AVAILABLE: {
    title: "Public verification can't be changed for this record",
    message: "The record isn't in a state that allows a public link right now. Refresh the page and check its status.",
    severity: "warning",
  },
  RECORD_NOT_SHAREABLE: {
    title: "This record can't be shared yet",
    message: "A public verification link can be created once the record is finalized, and not while it is in Trash.",
    severity: "warning",
  },
  // Release review (2026-09-30) — viewing a record is not exporting its
  // redacted derivative; the byte-release authority requires the capability.
  DERIVATIVE_DOWNLOAD_NOT_PERMITTED: {
    title: "You can't download this redacted copy",
    message:
      "You can view this record, but downloading its redacted copy needs a role with the derivative-download permission. Ask a workspace admin.",
    severity: "warning",
  },
  // Report / package generation and recovery (2026-09-26).
  GENERATION_NOT_PERMITTED: {
    title: "You can't generate outputs for this record",
    message:
      "You can view this record, but generating or recovering its report and verification package needs a role with that permission. Ask a workspace admin.",
    severity: "warning",
  },
  // ET-SEC-14 — a regeneration runs the workspace output policy of first
  // issuance (review before report, report/package switches, template rules).
  REPORT_BLOCKED_BY_POLICY: {
    title: "Blocked by workspace policy",
    message:
      "This workspace's policy does not allow this record's report now (for example, it must be reviewed first). Nothing was requested. A workspace admin can review the policy.",
    severity: "warning",
  },
  PACKAGE_BLOCKED_BY_POLICY: {
    title: "Blocked by workspace policy",
    message:
      "This workspace's policy does not allow this record's verification package now (for example, it must be reviewed first). Nothing was requested. A workspace admin can review the policy.",
    severity: "warning",
  },
  REPORT_BLOCKED_BY_TEMPLATE_POLICY: {
    title: "Blocked by the workflow's export rules",
    message:
      "The workflow this record belongs to does not allow its report now. Nothing was requested. A workspace admin can review the workflow's rules.",
    severity: "warning",
  },
  PACKAGE_BLOCKED_BY_TEMPLATE_POLICY: {
    title: "Blocked by the workflow's export rules",
    message:
      "The workflow this record belongs to does not allow its verification package now. Nothing was requested. A workspace admin can review the workflow's rules.",
    severity: "warning",
  },
  IDEMPOTENCY_KEY_REQUIRED: {
    title: "Please try again",
    message: "The request could not be sent safely. Reload the page and try again; no new version was created.",
    severity: "error",
  },
  IDEMPOTENCY_KEY_INVALID: {
    title: "Please try again",
    message: "The request could not be sent safely. Reload the page and try again; no new version was created.",
    severity: "error",
  },
  // B3B-F-102 (Free audit 0ea0, residual pass) — the same form submitted again
  // with different details after it already created something.
  IDEMPOTENCY_KEY_REUSED: {
    title: "Already created",
    message:
      "This form already created an item with different details, so nothing new was created. Find the original in the list, then start a new form.",
    severity: "warning",
  },
  NOT_A_RECORD_CONDITION: {
    title: "Nothing to recover for this condition",
    message:
      "This condition does not name a report or verification package, so there is no component to recover. Acknowledge, assign or resolve it instead.",
    severity: "info",
  },
  RECORD_WORKSPACE_UNRESOLVED: {
    title: "The record has no workspace",
    message:
      "The record this condition names has no workspace to recover it in (its owner has no personal workspace). Nothing was requested.",
    severity: "warning",
  },
  UPDATED_REPORT_REASON_REQUIRED: {
    title: "Add a reason for the updated report",
    message:
      "An updated report records why it was issued. Describe the later facts it should document, then try again; nothing was created.",
    severity: "info",
  },
  /*
   * B7A-F-006 — the linked replacement after PROOVRA withdrew a signing key
   * (regenerate route, `intent: "KEY_COMPROMISE_REPLACEMENT"`). Each refusal
   * says what is true and never implies a replacement exists.
   */
  KEY_COMPROMISE_REPLACEMENT_NOT_AFFECTED: {
    title: "Nothing to replace",
    message:
      "This record's latest report and verification package were not sealed with the withdrawn key, so there is nothing to replace. Nothing was requested.",
    severity: "info",
  },
  KEY_COMPROMISE_REPLACEMENT_RECORD_SIGNATURE_NOT_REPLACEABLE: {
    title: "This record's signature can't be replaced",
    message:
      "This record's own signature was made with the withdrawn key. A replacement cannot re-sign the record without changing its history, so none is issued. Verification shows the signature as made by a withdrawn key.",
    severity: "warning",
  },
  KEY_COMPROMISE_REPLACEMENT_NO_TRUSTWORTHY_SIGNER: {
    title: "A replacement can't be issued yet",
    message:
      "PROOVRA does not yet have a signing key that is unaffected. Nothing was requested and nothing was charged. Try again later.",
    severity: "warning",
  },
  KEY_COMPROMISE_REPLACEMENT_NOT_REQUESTED: {
    title: "The replacement wasn't requested",
    message: "The replacement could not be requested right now. Nothing was charged. Try again in a few minutes.",
    severity: "error",
  },
  VERIFICATION_ACCESS_STATE_NOT_CHANGEABLE: {
    title: "This verification page can't be changed here",
    message: "This verification page is in a state only PROOVRA operations can change. Nothing was changed.",
    severity: "warning",
  },
  KEY_COMPROMISE_REPLACEMENT_OTHER_REQUEST_ACTIVE: {
    title: "Another report version is being issued",
    message:
      "Another report version for this record is being issued now. It is sealed with a current key; check this record again when it finishes.",
    severity: "info",
  },
  KEY_COMPROMISE_REPLACEMENT_ATTEMPTS_EXHAUSTED: {
    title: "The replacement could not be issued",
    message: "The replacement could not be issued after several attempts. Nothing was changed or charged. Contact PROOVRA support to complete it.",
    severity: "error",
  },
  CONCURRENCY_LIMITED: {
    title: "Several versions are already being created",
    message:
      "New versions are already being created in this workspace. Try again when they finish; nothing was lost.",
    severity: "info",
  },
  EVIDENCE_NOT_LOCKED: {
    title: "This record isn't locked",
    message: "That action is only available on a record that has been sealed.",
    severity: "info",
  },
  FINALIZE_BLOCKED_BY_UPLOAD_SESSION: {
    title: "Upload still being verified",
    message:
      "This record can't be finalized until every uploaded file has been checked against its recorded fingerprint. That usually takes a moment — try again shortly.",
    severity: "info",
  },
  EVIDENCE_INTEGRITY_FAILED: {
    title: "This record's fingerprint no longer matches",
    message:
      "The stored material does not match the fingerprint recorded when the record was completed, so it cannot be regenerated. Capture or upload the material again as a new record. The existing record has not been altered.",
    severity: "error",
  },
  VERIFICATION_TEMPORARILY_UNAVAILABLE: {
    title: "Verification is temporarily unavailable",
    message:
      "Please try again in a few minutes. Your evidence data has not been changed.",
    severity: "warning",
  },
  VERIFICATION_POLICY_BLOCKED: {
    title: "Publishing is blocked by workspace policy",
    message:
      "Your workspace's verification policy does not allow this record to be published yet. A workspace admin can review the policy.",
    severity: "warning",
  },
  SIGNING_KEY_MISSING: {
    /*
     * A server-side configuration fault, not something the person can fix. The
     * server's own message tells an operator to re-run a seed script; that
     * sentence must never reach a customer, so this entry exists precisely to
     * replace it.
     */
    title: "This record can't be signed right now",
    message:
      "A signing problem is preventing this action. Your evidence data has not been changed. Please contact support with the reference below.",
    severity: "error",
  },
  FEATURE_DISABLED: {
    title: "This feature is turned off",
    message:
      "This capability is not currently enabled for your workspace. A workspace admin can turn it on.",
    severity: "info",
  },
  /**
   * HTTP 410 — the endpoint was RETIRED, not broken.
   *
   * Twenty-two routes answer 410 with a `*_RETIRED` code (NL_SEARCH_RETIRED,
   * COLLABORATION_TEAM_INVITE_RETIRED, INGEST_RETIRED …). Each already carries
   * a truthful server sentence, and every one of them was being discarded:
   * only `TEAM_CONFLICT` is allowed to show a server message, so a 410 fell
   * into the `status >= 400` bucket and read "We couldn't complete that
   * action — please review your input and try again."
   *
   * That is the exact failure this table was written to end. No input can fix
   * a retired endpoint, and "try again" is a lie about something that will
   * never succeed. `severity: "info"` because nothing went wrong: the caller
   * is simply out of date.
   */
  FEATURE_RETIRED: {
    title: "This feature is no longer available",
    message:
      "It has been retired and replaced. Nothing was changed. If you are using an older version of the app or an integration, update it to the current one.",
    severity: "info",
  },
  STEP_UP_REQUIRED: {
    title: "Confirm your identity to continue",
    message:
      "This action needs a second factor. Confirm your identity and try again — nothing has been changed yet.",
    severity: "warning",
  },
  STEP_UP_ENROLLMENT_REQUIRED: {
    title: "Set up two-factor authentication first",
    message:
      "This action requires two-factor authentication. Add a second factor in Security settings, then try again.",
    severity: "warning",
    actionLabel: "Security settings",
    actionHref: "/settings/security",
  },
  /**
   * T-029 — a privileged action needs a RECENT sign-in. The person is still
   * signed in for everything else, so this never says the session expired and
   * never signs anyone out. The clients offer a re-sign-in that returns to the
   * task (web: a sign-in window that keeps the page and its typed text).
   */
  REAUTH_REQUIRED: {
    title: "Sign in again to continue",
    message:
      "For your security, this action needs a recent sign-in. You're still signed in — sign in again to continue. Nothing has been changed.",
    severity: "warning",
    actionLabel: "Sign in again",
    actionHref: "/login",
  },
  /** The session is quarantined: reads continue, privileged actions are refused. */
  SESSION_QUARANTINED: {
    title: "This session can't make changes right now",
    message:
      "Unusual activity was detected on this sign-in, so it can still read but not perform sensitive actions. Sign out and sign in again, or ask a workspace admin. Nothing has been changed.",
    severity: "warning",
  },
  SESSION_BLOCKED: {
    title: "This action was blocked",
    message:
      "This sign-in shows a very high security risk, so sensitive actions are blocked. Sign out and sign in again. Nothing has been changed.",
    severity: "warning",
  },
  HIGH_RISK_ACTION_BLOCKED: {
    title: "This action was blocked",
    message:
      "Your workspace's security rules blocked this action. Nothing has been changed. A workspace admin can review the rules.",
    severity: "warning",
  },
  GOVERNANCE_BLOCKED: {
    title: "Blocked by workspace governance",
    message:
      "A governance rule in this workspace prevents this action. Nothing has been changed. A workspace admin can review the policy.",
    severity: "warning",
  },
  WORKSPACE_CONTEXT_REQUIRED: {
    title: "Choose a workspace first",
    message: "Select a workspace, then try this action again.",
    severity: "info",
  },
  /**
   * NOT "this workspace is full" — that is a different fact.
   *
   * Seats are allocated under an advisory lock, so simultaneous acceptances
   * serialise instead of over-allocating. This is what the loser of that
   * contention sees, and the invitation is untouched and still acceptable. The
   * copy has to invite a retry rather than send somebody to an admin for a
   * seat they may not need.
   */
  ACCOUNT_PASSWORD_PROOF_REQUIRED: {
    title: "Set a new password first",
    message:
      "Your invitation is still valid. Set a new password from the reset email, then open this invitation again.",
    severity: "warning",
  },
  CONTRACT_MANAGED_CLOSURE: {
    title: "Closing this organization is arranged with us",
    message:
      "This organization is under contract. Contact your account manager to close it.",
    severity: "warning",
  },
  OWNER_TARGET_NOT_ACTIVE: {
    title: "Choose an active member",
    message:
      "Ownership can only move to someone who is an active member of this organization.",
    severity: "warning",
  },
  TERMINATION_OPERATOR_CONTROLLED: {
    title: "This closure can't be cancelled here",
    message:
      "Your contract is ending. Contact your account manager about this closure.",
    severity: "warning",
  },
  WORKSPACE_NOT_OPERATING: {
    title: "This link is no longer accepting evidence",
    message:
      "The workspace behind this link is not operating at the moment. Contact the person who sent it to you.",
    severity: "warning",
  },
  WORKSPACE_SEAT_CONTENTION: {
    title: "Too many people are joining at once",
    message:
      "Your invitation is still valid. Try accepting it again in a moment.",
    severity: "warning",
  },
  WORKSPACE_MEMBERSHIP_REQUIRED: {
    title: "You're not a member of this workspace",
    message:
      "Ask a workspace admin to add you, or switch to a workspace you belong to.",
    severity: "warning",
  },
  WORKSPACE_CREATION_NOT_SELF_SERVICE: {
    title: "Workspaces aren't self-service on this plan",
    message:
      "Your organization creates workspaces centrally. Ask an organization admin to set one up.",
    severity: "info",
  },
  STALE_MEMBERSHIP_GENERATION: {
    title: "Your access changed while you were working",
    message:
      "Your membership was updated in another session. Refresh the page to pick up the change — nothing has been changed here.",
    severity: "warning",
  },
  SUBSCRIPTION_NOT_FOUND: {
    title: "No active subscription",
    message: "There's no subscription on this account to change yet.",
    severity: "info",
    actionLabel: "View plans",
    actionHref: "/billing",
  },
  SUBSCRIPTION_ALREADY_ACTIVE: {
    title: "You already have a subscription",
    message: "You already have a subscription on this account. Use Manage plan to change it instead of buying a second one.",
    severity: "info",
  },
  CHECKOUT_REQUIRED: {
    title: "Finish checkout to continue",
    message: "This change needs to go through checkout before it takes effect.",
    severity: "info",
    actionLabel: "View billing",
    actionHref: "/billing",
  },
  CANCELLATION_REQUIRED: {
    title: "Cancel the current plan first",
    message:
      "This change can't be applied while the current plan is still running. Cancel it first, then try again.",
    severity: "info",
    actionLabel: "View billing",
    actionHref: "/billing",
  },
  PROVIDER_CANCELLATION_FAILED: {
    title: "The cancellation didn't go through",
    message:
      "We couldn't complete the cancellation with the payment provider. Nothing was changed and you have not been charged again. Please try again in a moment.",
    severity: "error",
    actionLabel: "View billing",
    actionHref: "/billing",
  },
  STORAGE_ADDON_NOT_FOUND: {
    title: "Storage add-on not found",
    message: "That storage add-on is no longer on this account.",
    severity: "info",
    actionLabel: "View billing",
    actionHref: "/billing",
  },
  STORAGE_ADDON_NOT_LINKED: {
    title: "Storage add-on isn't linked yet",
    message:
      "This add-on hasn't finished linking to your subscription. Try again shortly, or contact support if it persists.",
    severity: "warning",
    actionLabel: "View billing",
    actionHref: "/billing",
  },
  // BILLING (2026-09-28) — storage checkout refusals from billing.routes.ts.
  PAYPAL_STORAGE_APPROVAL_PENDING: {
    title: "A storage checkout is already open",
    message:
      "A PayPal storage purchase is already open on this account. Check it under Billing activity before starting another.",
    severity: "info",
    actionLabel: "View billing",
    actionHref: "/billing",
  },
  STORAGE_ADDON_CURRENCY_MISMATCH: {
    title: "The storage price changed",
    message: "The storage offer's currency changed since this page loaded. Refresh Billing and try again. Nothing was charged.",
    severity: "info",
    actionLabel: "View billing",
    actionHref: "/billing",
  },
  LEGACY_ONE_TIME_ADDON_NOT_CANCELLABLE: {
    title: "This purchase can't be cancelled",
    message:
      "One-time storage purchases don't renew, so there is nothing to cancel. The storage stays on your account.",
    severity: "info",
  },
  /**
   * A bulk reviewer action (Escalate, Pause, Request more information) whose
   * note was missing or whitespace-only (2026-10-24). Customer-correctable.
   */
  REVIEW_NOTE_REQUIRED: {
    title: "This action needs a note",
    message: "Add a short note explaining the action and try again.",
    severity: "warning",
  },
  REVIEW_PERMISSION_DENIED: {
    title: "You're not a reviewer on this workspace",
    message:
      "Review actions are limited to members with a reviewer role. Ask a workspace admin if you need it.",
    severity: "warning",
  },
  REVIEW_ACTOR_BLOCKED: {
    title: "Your membership isn't active",
    message:
      "Review actions need an active membership in this workspace. Ask a workspace admin to restore it.",
    severity: "warning",
  },
  /**
   * Free audit F-10 — the plan gates of `POST /v1/cases` and intake-link
   * creation (billing-enforcement.service.ts assertWorkspaceAllowsCases /
   * assertWorkspaceAllowsIntake, 409). Unmapped, the native app read them as
   * "Please review your input" — about a plan, not an input. The gate is the
   * ACTIVE workspace's plan, so the copy says "this workspace", not "your".
   */
  CASES_NOT_INCLUDED: {
    title: "Cases aren't included in this plan",
    message:
      "This workspace's plan doesn't include cases. Your evidence records remain available — upgrade to group them into cases.",
    severity: "info",
    actionLabel: "View plans",
    actionHref: "/billing",
  },
  INTAKE_NOT_INCLUDED: {
    title: "Intake links aren't included in this plan",
    message:
      "This workspace's plan doesn't include external intake links. Your evidence records remain available — upgrade to collect evidence from others.",
    severity: "info",
    actionLabel: "View plans",
    actionHref: "/billing",
  },
  CASES_MANAGE_REQUIRED: {
    title: "You can't manage cases here",
    message:
      "Managing cases needs additional permissions in this workspace. Ask a workspace admin for access.",
    severity: "warning",
  },
  CASE_DELETE_DENIED: {
    title: "You can't delete this case",
    message:
      "Deleting a case needs additional permissions in this workspace. Ask a workspace admin, or archive it instead.",
    severity: "warning",
  },
  CASE_RENAME_DENIED: {
    title: "You can't rename this case",
    message:
      "Renaming a case needs additional permissions in this workspace. Ask a workspace admin for access.",
    severity: "warning",
  },
  CASE_ACCESS_TARGET_NOT_MEMBER: {
    title: "That person isn't an active member of this workspace",
    message:
      "Only active members of the workspace that owns this case can be given access to it.",
    severity: "warning",
  },
  ILLEGAL_MEMBERSHIP_TRANSITION: {
    title: "That membership change isn't possible",
    message:
      "This member's current state doesn't allow that change. Refresh the members list to see where they are now.",
    severity: "warning",
  },
  // PRO-T2-11 / PRO-T2-02 — organization member and invitation refusals, by code.
  MEMBERSHIP_ALREADY_REMOVED: {
    title: "Already removed",
    message: "This person is no longer a member of the organization. To bring them back, send a new invitation.",
    severity: "info",
  },
  MEMBERSHIP_NOT_FOUND: {
    title: "Member not found",
    message: "This membership no longer exists. Refresh the members list.",
    severity: "warning",
  },
  OWNER_ACTION_REQUIRES_OWNER: {
    title: "Owner action",
    message: "Only an organization owner can make this change to an owner.",
    severity: "warning",
  },
  LAST_OWNER_PROTECTED: {
    title: "The organization needs an owner",
    message: "This is the last active owner. Make someone else an owner first.",
    severity: "warning",
  },
  ROLE_CEILING_EXCEEDED: {
    title: "Role above your own",
    message: "You can't invite someone at a role higher than your own.",
    severity: "warning",
  },
  INVITE_ALREADY_ACCEPTED: {
    title: "Invitation already accepted",
    message: "This invitation has already been accepted, so it can't be changed.",
    severity: "info",
  },
  INTERNAL_MEMBER: {
    title: "This person is a workspace member",
    message:
      "Their access is managed on the Members page rather than as an external grant.",
    severity: "info",
  },
  OWNERSHIP_TRANSFER_REQUIRED: {
    title: "Transfer ownership first",
    message:
      "You're the owner of this organization. Transfer ownership to someone else, or close the organization, before leaving it.",
    severity: "warning",
  },
  TRANSFER_TARGET_REQUIRED: {
    title: "Re-assign their work first",
    message:
      "This member still owns evidence or cases here. Choose who should take them over, then remove the member.",
    severity: "warning",
  },
  INVALID_TRANSFER_TARGET: {
    title: "Choose a different person",
    message:
      "Ownership can't be transferred to the member being removed. Pick another active member.",
    severity: "warning",
  },
  HIGH_SECURITY_PREREQUISITES_UNMET: {
    title: "High-security mode isn't ready yet",
    message:
      "Some prerequisites for this organization aren't met. Review the outstanding items in Security settings, then activate again.",
    severity: "warning",
  },
  MFA_POLICY_VERSION_CONFLICT: {
    title: "The policy changed while you were editing",
    message:
      "Someone else saved a change to this workspace's two-factor policy. Reload to see the current settings, then reapply yours. Nothing you entered has been saved.",
    severity: "warning",
  },
  POLICY_NOT_PROVISIONED: {
    title: "This policy isn't available yet",
    message:
      "The security policy for this organization is still being set up. Try again in a moment.",
    severity: "warning",
  },
  CAPTURE_SESSION_NOT_EDITABLE: {
    title: "This capture is closed",
    message:
      "The capture session has already been completed, so it can no longer be changed. Start a new capture to add more.",
    severity: "info",
  },
  AI_CHAT_RATE_LIMITED: {
    title: "Too many assistant requests",
    message: "Wait a moment before asking again. Your evidence workflows are unaffected.",
    severity: "warning",
  },
  AI_CHAT_TIMEOUT: {
    title: "The assistant took too long",
    message:
      "No answer came back in time. Try asking again, or ask a shorter question. Your evidence workflows are unaffected.",
    severity: "warning",
  },
  AI_WORKSPACE_POLICY_DENIED: {
    /*
     * The server sends its own policy reason here. It is NOT repeated: a
     * workspace policy string is administrative configuration, and the person
     * being refused needs to know who can change it, not how it is worded.
     */
    title: "The assistant is restricted in this workspace",
    message:
      "Your workspace's AI policy doesn't allow this request. A workspace admin can review the policy.",
    severity: "warning",
  },
  NETWORK_ERROR: {
    title: "Connection problem",
    message: "We couldn't reach the service. Check your connection and try again — your evidence data has not been changed.",
    severity: "error",
  },
};

/**
 * CODES WHOSE SERVER MESSAGE IS THE ANSWER.
 *
 * `USER_FACING_ERRORS` answers "what does this code always mean?", which is
 * the right question for a code with one outcome. Some domain refusals do not
 * have one: `team_conflict` is raised for the last-LEAD invariant on
 * suspend, on remove and on demote, and each carries a different, already
 * user-safe sentence naming the operation and the way out.
 *
 * So for these codes — and only these — the server's own message is rendered.
 * A deliberate, bounded exception, safe because each is a fixed literal in our
 * own domain layer, interpolates nothing, and is never used by the 500
 * handler. Both clients apply the same length bound and the same refusal of
 * the synthetic "HTTP nnn: API error" placeholder.
 */
export const SERVER_MESSAGE_ERROR_CODES: Record<
  string,
  { title: string; severity: UserFacingErrorSeverity }
> = {
  /**
   * Members re-audit LEAD-01 — live, not dead: the Collaboration Team service
   * emits it as `team_conflict` (collaboration-team.service.ts `E.conflict`)
   * with a sentence naming the operation (last LEAD, …), and the client
   * normalises codes before this lookup. Proof:
   * apps/web/__tests__/collaboration-team-domain-errors.test.ts.
   */
  TEAM_CONFLICT: {
    title: "That change isn't possible yet",
    severity: "warning",
  },
  /**
   * A generation, recovery or new-version request the server declined. The
   * message is chosen server-side from a closed table keyed by the bounded
   * reason (legal hold, escalated to operators, integrity review, ...), so it
   * is the most specific safe sentence available.
   */
  OUTPUT_ACTION_UNAVAILABLE: {
    title: "This action isn't available",
    severity: "warning",
  },
  /*
   * RGA-01 — the report generation / updated-report endpoint's bounded declines.
   * Each carries a specific, actionable, safe server message; without an entry
   * here `toSafeUserError` fell through to the transport status and told the
   * customer "Please review your input and try again." about an integrity
   * failure, a missing reason or a permission refusal. These codes are already
   * classified `customer` in the error-code registry.
   */
  EVIDENCE_INTEGRITY_FAILED: {
    title: "This record's integrity check did not pass",
    severity: "error",
  },
  GENERATION_NOT_PERMITTED: {
    title: "You don't have permission to do that",
    severity: "warning",
  },
  UPDATED_REPORT_REASON_REQUIRED: {
    title: "A reason is required",
    severity: "warning",
  },
  IDEMPOTENCY_KEY_REQUIRED: {
    title: "Couldn't start the updated report",
    severity: "warning",
  },
  IDEMPOTENCY_KEY_INVALID: {
    title: "Couldn't start the updated report",
    severity: "warning",
  },
  CONCURRENCY_LIMITED: {
    title: "Several updated reports are already in progress",
    severity: "warning",
  },
};

/** The placeholder a client substitutes when a body carries no message. */
export const SYNTHETIC_ERROR_MESSAGE = /^HTTP \d{3}: API error$/;
export const SERVER_MESSAGE_MAX_LENGTH = 240;

/** Case-insensitive lookup. The clients never index the table directly. */
export function userFacingErrorFor(code: string | null | undefined): UserFacingError | null {
  if (typeof code !== "string" || code.trim() === "") return null;
  return USER_FACING_ERRORS[code.trim().toUpperCase()] ?? null;
}

/**
 * T-028 — WHY A STEP-UP OR A FRESH SIGN-IN IS ASKED FOR.
 *
 * The gate's refusal carries `error.details.reason`; both clients render the
 * matching sentence beside the challenge, so "workspace policy" and "unusual
 * sign-in activity" read differently. A reason this table does not know shows
 * nothing extra (the generic copy stands); it never shows the raw value.
 */
const STEP_UP_POLICY_FLAG_SENTENCES: Record<string, string> = {
  requireStepUpForApprove: "Your workspace asks for a second factor to approve reviews.",
  requireStepUpForReject:
    "Your workspace asks for a second factor to reject, archive, close or reopen reviews.",
  requireStepUpForEscalationResolve:
    "Your workspace asks for a second factor to resolve or suppress escalations.",
  requireStepUpForBulk: "Your workspace asks for a second factor for bulk review actions.",
};

const STEP_UP_REASON_SENTENCES: Record<string, string> = {
  elevated_session_risk:
    "We noticed unusual sign-in activity on your account (for example sign-ins from several networks at once), so this action needs a second factor.",
  high_session_risk:
    "This sign-in shows a high security risk, so this action needs a fresh sign-in.",
  session_age_window:
    "Your sign-in is older than this action allows, so it needs a fresh sign-in. You're still signed in for everything else.",
  legacy_session:
    "This sign-in predates the current session security checks, so this action needs a fresh sign-in.",
  save_policy_requires_mfa:
    "Saving review settings needs a second factor here, because it can lower protection.",
  save_policy_requires_reauth:
    "Saving review settings asks you to confirm it's you, because it can lower protection.",
  action_requires_step_up: "This action always needs a second factor.",
};

/** The sentence for a refusal's `details.reason`, or null when none applies. */
export function stepUpReasonSentence(reason: unknown): string | null {
  if (typeof reason !== "string" || reason.length === 0) return null;
  if (reason.startsWith("policy_flag:")) {
    return STEP_UP_POLICY_FLAG_SENTENCES[reason.slice("policy_flag:".length)] ?? null;
  }
  return STEP_UP_REASON_SENTENCES[reason] ?? null;
}

/**
 * T-027 — the enrolment state names why a second factor is needed here.
 * Without a reason it states the action's own requirement.
 */
export function stepUpEnrollmentSentence(
  reason: unknown,
  /**
   * 2026-12-01 — the kinds the server said this action accepts
   * (`acceptedFactors` on STEP_UP_ENROLLMENT_REQUIRED). Named exactly, so a
   * passkey is never offered where only an authenticator app or a phone
   * counts. Absent: the sentence names no particular kind.
   */
  acceptedFactors?: ReadonlyArray<string> | null,
): string {
  const why = stepUpReasonSentence(reason);
  const accepted = acceptedFactorWords(acceptedFactors);
  const base = accepted
    ? `This account has no second factor it can use here. This action accepts ${accepted}. Signing in with your password again does not replace it.`
    : "This account has no second factor it can use here. Signing in with your password again does not replace it.";
  return why ? `${why} ${base}` : `This action needs a second factor. ${base}`;
}

const ENROLLMENT_FACTOR_WORDS: Record<string, string> = {
  PASSKEY: "a passkey or security key",
  IDP_REAUTH: "your organization's sign-in",
  TOTP: "an authenticator app",
  SMS: "a verified phone",
  WHATSAPP: "a verified phone",
};

function acceptedFactorWords(kinds: ReadonlyArray<string> | null | undefined): string | null {
  const words: string[] = [];
  for (const kind of kinds ?? []) {
    const w = ENROLLMENT_FACTOR_WORDS[kind];
    if (w && !words.includes(w)) words.push(w);
  }
  if (words.length === 0) return null;
  if (words.length === 1) return words[0]!;
  return `${words.slice(0, -1).join(", ")} or ${words[words.length - 1]}`;
}

/**
 * T-029 — the re-sign-in sentence for a `reauth_required` refusal, naming the
 * action's session window when the server sent one.
 */
export function reauthRequiredSentence(details: {
  reason?: unknown;
  windowHours?: unknown;
} | null | undefined): string {
  const hours = typeof details?.windowHours === "number" && details.windowHours > 0 ? details.windowHours : null;
  if (details?.reason === "session_age_window" && hours) {
    return `For your security, sign in again to continue: this action needs a sign-in from the last ${hours} hours. You're still signed in for everything else, and nothing has been changed.`;
  }
  const why = stepUpReasonSentence(details?.reason);
  return `${why ? `${why} ` : "For your security, sign in again to continue. "}Nothing has been changed.`;
}
