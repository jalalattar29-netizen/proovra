/**
 * PROOVRA Feedback System — the disposition of every bounded error code.
 *
 * ---------------------------------------------------------------------------
 * WHY THIS EXISTS
 * ---------------------------------------------------------------------------
 *
 * The API emits ~100 bounded error codes. `toSafeUserError` maps the ones it
 * knows and buckets the rest by HTTP status, which is a safe default and
 * frequently a useless one: the 401 bucket says "your session expired", and
 * for a mistyped password on the sign-in page that was not merely vague but
 * false. The information needed to say something true was on the wire the
 * whole time.
 *
 * The failure mode is silent. Nothing breaks when a new code has no copy — it
 * just quietly renders as a generic sentence, and nobody finds out until a
 * customer describes a screen nobody can reproduce. So the decision is made
 * explicit HERE and enforced by `__tests__/error-code-coverage.test.ts`: a new
 * bounded code that reaches this repository fails the suite until somebody
 * classifies it.
 *
 * ---------------------------------------------------------------------------
 * WHAT THIS IS NOT
 * ---------------------------------------------------------------------------
 *
 * It is NOT a second error map. No copy lives here — `toSafeUserError` owns
 * the shared default and each contextual surface owns its overrides. This file
 * records only WHICH of the three treatments a code was deliberately given,
 * and the guard checks the claim against the actual source rather than
 * trusting it.
 *
 * It does NOT demand copy for every code. Most of these should stay generic,
 * and several must. Forcing customer copy onto an anti-enumeration 404 would
 * turn a security property into a defect.
 */

/**
 * CUSTOMER — a person sees a specific, safe explanation.
 *
 *   `where: "global"`     an entry in `toSafeUserError`'s CODE_MAP, shown
 *                         wherever the code appears.
 *   `where: <file path>`  contextual copy owned by one surface, because the
 *                         right sentence depends on where you are standing.
 *                         The guard asserts the file really handles it.
 *
 * GENERIC — deliberately answered by the HTTP-status bucket, and the reason
 * is recorded. Two kinds qualify and no others:
 *   - saying more would leak (existence, tenancy, credentials, policy internals)
 *   - there is genuinely nothing useful to say (an unexpected server fault)
 *
 * INTERNAL — the code cannot reach a customer at all: platform-admin consoles,
 * machine-to-machine integration APIs, cron endpoints, and success/outcome
 * codes that are not failures in the first place.
 */
export type ErrorCodeDisposition =
  /*
   * A CUSTOMER entry may also carry a reason.
   *
   * `why` was required on generic and internal and forbidden on customer,
   * which reads as "only a withheld message needs explaining". The opposite
   * is sometimes true: LEGAL_DOCUMENT_NOT_FOUND is a customer-facing 404 and
   * the note beside it explains why it is NOT anti-enumeration — the one
   * thing a reader of this table would otherwise assume about a NOT_FOUND.
   * Optional, because most customer entries have nothing to add.
   */
  | { disposition: "customer"; where: "global" | string; why?: string }
  | { disposition: "generic"; why: string }
  | { disposition: "internal"; why: string };

const PUBLIC_INTAKE = "apps/web/app/intake/[token]/page.tsx";
const OWNER_DESTRUCTION_PANEL = "apps/web/app/(app)/evidence/[id]/components/OwnerDestructionApprovalPanel.tsx";
const REGISTER = "apps/web/app/register/page.tsx";
const EXCHANGE = "apps/web/app/(app)/exchange/page.tsx";
const MANAGE_VERIFICATION_PAGE = "apps/web/components/evidence-outputs/ManageVerificationPagePanel.tsx";
const QC_REVIEW = "apps/web/app/(app)/review/qc/_section.tsx";
const CODING_SCHEMAS = "apps/web/app/(app)/review/schemas/_template-editor.tsx";
const SSO_CONNECTIONS = "apps/web/app/(app)/security-center/sso/_sections/IdentityProvidersSection.tsx";
// MOBILE-002 — the native SSO handoff is answered by the mobile app, not the web.
const NATIVE_SSO = "apps/mobile/src/auth/use-sso-sign-in.ts";

export const ERROR_CODE_DISPOSITIONS: Readonly<
  Record<string, ErrorCodeDisposition>
> = {

  // Post-release support-access hardening: operator-only refusals.
  SUPPORT_DISCLOSURE_AUDIT_UNAVAILABLE: { disposition: "internal", why: "Platform-admin search and evidence disclosures under a support grant; failure prevents disclosure and is reported to the operator." },
  SUPPORT_ACCESS_FAILED: { disposition: "internal", why: "Platform staff emergency-access start; failure rolls back the grant and is reported to the operator." },
  SUPPORT_ACCESS_ESCALATION_SELF: { disposition: "internal", why: "Platform staff co-signature endpoint; an operator cannot approve their own emergency start." },
  SUPPORT_ACCESS_ACCOUNT_HOLDER_APPROVAL_REQUIRED: { disposition: "internal", why: "Platform staff emergency-access policy refusal; personal accounts require the account holder's approval." },
  SUPPORT_ACCESS_ESCALATION_OPERATOR_INVALID: { disposition: "internal", why: "Platform staff co-signature endpoint; its selected operator must currently be platform staff." },
  SUPPORT_ACCESS_ESCALATION_UNAVAILABLE: { disposition: "internal", why: "Platform staff co-signature endpoint; failure prevents storing the co-signature." },
  SUPPORT_CONTEXT_AUDIT_UNAVAILABLE: { disposition: "internal", why: "Support operator context entry; failure prevents minting the support-context token." },

  // -- Authentication -------------------------------------------------------
  INVALID_CREDENTIALS: { disposition: "customer", where: "global" },
  EMAIL_NOT_VERIFIED: { disposition: "customer", where: "global" },
  EMAIL_ALREADY_EXISTS: { disposition: "customer", where: REGISTER },
  // B1-F-004 — Google/Apple sign-in for an address an existing account holds.
  EXISTING_ACCOUNT_SIGN_IN_REQUIRED: { disposition: "customer", where: "global" },
  MFA_POLICY_VERSION_CONFLICT: { disposition: "customer", where: "global" },
  // PRO-A1-05 — second-factor lockout window at sign-in (429 + Retry-After).
  MFA_TEMPORARILY_LOCKED: { disposition: "customer", where: "global" },
  INVALID_OR_EXPIRED: {
    disposition: "generic",
    why:
      "Email verification and password-reset tokens. Distinguishing 'expired' from " +
      "'never existed' would confirm that an address is registered, which is the " +
      "one thing these flows refuse to say.",
  },

  // -- Validation -----------------------------------------------------------
  VALIDATION_ERROR: { disposition: "customer", where: "global" },
  INVALID_REQUEST: { disposition: "customer", where: "global" },
  INVALID_DECLARATION: { disposition: "customer", where: "apps/web/app/withdrawal/page.tsx" },
  DECLARATION_CONFLICT: { disposition: "customer", where: "apps/web/app/withdrawal/page.tsx" },
  INVALID_REVIEW: { disposition: "internal", why: "Only platform administrators record withdrawal case references." },
  REVIEW_CONFLICT: { disposition: "internal", why: "Only the admin withdrawal inbox can close a case." },
  INVALID_BODY: { disposition: "customer", where: "global" },
  INVALID_QUERY: { disposition: "customer", where: "global" },
  INVALID_IDENTIFIER: { disposition: "customer", where: "global" },
  INVALID_ORG_ID: { disposition: "customer", where: "global" },
  INVALID_WORKSPACE_ID: { disposition: "customer", where: "global" },
  INVALID_CURSOR: {
    disposition: "internal",
    why: "A pagination cursor the UI produced itself; a person never types one.",
  },
  LEGAL_HOLD_DISCLOSURE_OWNER_ONLY: {
    disposition: "internal",
    why: "GOV-012 — the legal-hold disclosure setting is changed only through the governance settings API by the workspace owner; no web page sends it, so a person never sees this refusal in the UI.",
  },
  // The trash restore of a never-sealed capture (and MATRIX-M626's owner
  // approval) refuse with this; shared copy in user-facing-errors.
  EVIDENCE_NOT_SEALED: { disposition: "customer", where: "global" },
  // MATRIX-M626 (decision I) — refusals of POST /v1/evidence/:id/owner-destruction-approval.
  // Closure phase 2: the record page's owner approval panel says each one.
  DESTRUCTION_REVIEW_REQUIRED: { disposition: "customer", where: OWNER_DESTRUCTION_PANEL },
  EVIDENCE_NOT_IN_TRASH: { disposition: "customer", where: OWNER_DESTRUCTION_PANEL },
  EVIDENCE_ALREADY_DESTROYED: { disposition: "customer", where: OWNER_DESTRUCTION_PANEL },
  // As a response code: the owner approval withdrawal (DELETE) while destruction
  // is claimed. The lifecycle service's same-named value reaches the web as a
  // lifecycle blockReason in the record projection, not as an error code.
  DESTRUCTION_IN_PROGRESS: { disposition: "customer", where: OWNER_DESTRUCTION_PANEL },
  // NEW-RG-19-1 (decision G) — POST /v1/evidence-requests/:id/recipient-contact.
  // Closure phase 2: the request page's reveal control says it (and offers no
  // reveal on a link-backed request, so this is the stale-page answer).
  REVEAL_VIA_INTAKE_LINK: {
    disposition: "customer",
    where: "apps/web/app/(app)/evidence-requests/[id]/_components/EvidenceRequestRecipientContact.tsx",
  },
  // Closure phase 2 (PRO-CENZ-01) — typed 410 tombstones of retired routes no
  // first-party client calls; a stale or third-party caller is told where to go.
  EXTERNAL_REVIEW_SINGLE_INVITATION_RETIRED: {
    disposition: "internal",
    why: "EP-0425 tombstone: no web, native or extension build ever called POST /v1/external-review/invitations; the web issues through /invitations/bulk.",
  },
  EXTERNAL_REVIEW_SEND_EMAIL_RETIRED: {
    disposition: "internal",
    why: "EP-0446 tombstone: no first-party client ever called send-email; the console re-delivers through /resend.",
  },
  REDACTION_POLICY_PATCH_RETIRED: {
    disposition: "internal",
    why: "EP-0934 tombstone: no first-party client ever sent PATCH /v1/redaction/policy; the web writes versioned policies.",
  },
  REVIEW_SAVED_VIEWS_RETIRED: {
    disposition: "internal",
    why: "2026-12-03 tombstone: the Review Inbox no longer offers saved views and no web, native or extension build calls /v1/reviewer-ops/saved-views; each Inbox view has its own address.",
  },
  SEARCH_RELATIONSHIP_CREATE_RETIRED: {
    disposition: "internal",
    why: "EP-1066 tombstone: no first-party client ever posted /v1/search/relationships; web and native link through /v1/evidence/:id/relationships.",
  },
  SUPPRESSION_REASON_REQUIRED: {
    disposition: "internal",
    why: "OPS-030 — the Operations drawer and bulk toolbar ask for the reason and keep the control disabled until one is given, so a person never sends a suppression without it.",
  },

  // -- Authorization / anti-enumeration ------------------------------------
  FORBIDDEN: { disposition: "customer", where: "global" },
  NOT_FOUND: { disposition: "customer", where: "global" },
  LEGAL_DOCUMENT_NOT_FOUND: {
    disposition: "customer",
    where: "global",
    why:
      "NOT anti-enumeration. The legal corpus is public — every slug it serves " +
      "is linked from the marketing site and the app — so a 404 here leaks " +
      "nothing and means exactly what it says: there is no document by that " +
      "name. A reader who followed a stale link is owed that sentence rather " +
      "than a generic failure, because the recovery is to go to the current " +
      "link, and nothing else on the page can tell them so.",
  },
  CASE_NOT_FOUND: {
    disposition: "generic",
    why:
      "Anti-enumeration. A case outside the caller's tenancy answers exactly as a " +
      "case that does not exist; naming the difference is the leak.",
  },
  INVALID_PREVIEW_REQUEST: {
    disposition: "generic",
    why: "The viewer constructs the request. Internal validation details do not help the user correct it.",
  },
  OFFICE_PREVIEW_UNAVAILABLE: {
    disposition: "generic",
    why: "The viewer handles preview availability locally. Keep converter and storage diagnostics private.",
  },
  PREVIEW_DENIED: {
    disposition: "generic",
    why: "Do not disclose which access or download policy prevented a preview.",
  },
  PREVIEW_ITEM_NOT_FOUND: {
    disposition: "generic",
    why: "Do not reveal whether a particular item belongs to the evidence record.",
  },
  EVIDENCE_NOT_FOUND: {
    disposition: "generic",
    why: "Anti-enumeration, as CASE_NOT_FOUND.",
  },
  GRANT_NOT_FOUND: {
    disposition: "generic",
    why: "Anti-enumeration, as CASE_NOT_FOUND.",
  },
  EXPORT_SNAPSHOT_NOT_FOUND: {
    disposition: "generic",
    why: "Anti-enumeration, as CASE_NOT_FOUND.",
  },
  REVIEW_WORKFLOW_NOT_FOUND: {
    disposition: "generic",
    why:
      "Also the answer for a workflow outside the viewer's reach, so naming it " +
      "would confirm the review exists. It must read as an ordinary 404.",
  },
  MFA_ENROLLMENT_REQUIRED: { disposition: "customer", where: "apps/web/app/login/page.tsx" },
  // Closure 2 (sem item 2) — a member who still pays is asked to acknowledge
  // that leaving moves no billing; the organization page shows the payer
  // confirm step for exactly this code.
  PAYER_OBLIGATION_ACKNOWLEDGEMENT_REQUIRED: { disposition: "customer", where: "apps/web/app/(app)/organizations/[id]/page.tsx" },
  METRICS_SCRAPE_TOKEN_NOT_CONFIGURED: {
    disposition: "internal",
    why: "Answers the metrics scraper on an operator endpoint; no product surface calls it.",
  },
  CROSS_TENANT: {
    disposition: "generic",
    why:
      "The refusal itself confirms that the named resource exists in SOME other " +
      "workspace. It must read as an ordinary 404.",
  },
  REVIEW_PERMISSION_DENIED: { disposition: "customer", where: "global" },
  REVIEW_ACTOR_BLOCKED: { disposition: "customer", where: "global" },
  /**
   * 2026-12-01 — a Review-settings save without the policy version it read is
   * refused (no blind last-writer-wins). The panel always sends it; when it
   * cannot, it says so and offers Reload.
   */
  POLICY_EXPECTED_VERSION_REQUIRED: {
    disposition: "customer",
    where: "apps/web/components/reviewer-experience/ReviewerSlaPolicyPanel.tsx",
  },
  /**
   * A-FEAT-7 — the QC reviewer decided the sampled review (409). Customer-
   * correctable: choose, or ask for, a reviewer who did not decide it.
   */
  QC_REVIEWER_NOT_INDEPENDENT: { disposition: "customer", where: QC_REVIEW },
  /**
   * The reviewer-ops plan gate (2026-10-24): a 403 naming the capability the
   * workspace's plan does not include. The caller is a proven member, so
   * stating the commercial reason leaks nothing, and the shared catalog's
   * ENTITLEMENT_REQUIRED copy ("not available on your plan") already says it.
   */
  ENTITLEMENT_REQUIRED: { disposition: "customer", where: "global" },
  // WS-ENT (PRO-NC-08) — batch analysis / quotas could not evaluate the
  // caller's permission (a dependency outage), answered 503.
  AUTHORIZATION_UNAVAILABLE: {
    disposition: "generic",
    why: "A server-side dependency outage: the 503 bucket's 'temporarily unavailable, try again' is the whole truth and naming the authorization layer adds nothing a person can act on.",
  },
  // WS-ENT (PRO-R3-07, DEC-12) — an operator entitlement grant without an expiry.
  ENTITLEMENT_GRANT_EXPIRY_REQUIRED: {
    disposition: "internal",
    why: "Only the platform-admin contract panel posts entitlement grants and it always sends an expiry; a customer never reaches this route.",
  },
  /**
   * A bulk reviewer action whose note was missing or whitespace-only
   * (2026-10-24). Customer-correctable: add the note and retry.
   */
  REVIEW_NOTE_REQUIRED: { disposition: "customer", where: "global" },
  CASES_MANAGE_REQUIRED: { disposition: "customer", where: "global" },
  CASE_DELETE_DENIED: { disposition: "customer", where: "global" },
  // Members re-audit B3 — the Evidence Request reviewer passes the one assignee authority.
  REVIEW_ASSIGNEE_NOT_PLACED: { disposition: "customer", where: "global" },
  REVIEW_ASSIGNEE_NOT_ELIGIBLE: { disposition: "customer", where: "global" },
  // Review remediation 2026-11-27 finding B — an OVERTURNED / PARTIAL challenge
  // resolution whose superseding (Reopen / round advance) failed; the whole
  // resolution rolled back. The Challenged decisions page says so.
  DISAGREEMENT_SUPERSEDE_FAILED: { disposition: "customer", where: "apps/web/app/(app)/review/disagreements/page.tsx" },
  CASE_RENAME_DENIED: { disposition: "customer", where: "global" },
  CASE_ACCESS_TARGET_NOT_MEMBER: { disposition: "customer", where: "global" },
  NOT_A_MEMBER: {
    disposition: "generic",
    why: "An automation rule naming a person outside the workspace. Saying more would confirm whether an id belongs to another tenant.",
  },
  WORKSPACE_MEMBERSHIP_REQUIRED: { disposition: "customer", where: "global" },
  WORKSPACE_CONTEXT_REQUIRED: { disposition: "customer", where: "global" },
  /**
   * CUSTOMER-FACING, and deliberately not a capacity refusal.
   *
   * Workspace seats are allocated under an advisory lock shared by the two
   * acceptance paths, so simultaneous acceptances serialise rather than
   * over-allocating. This is what the loser of that contention sees after the
   * bounded retry: the invitation is UNTOUCHED and still acceptable, and the
   * workspace may well have room.
   *
   * It needs its own words for exactly that reason. Falling back to the 409
   * bucket would read as "this workspace is full", which is a different fact
   * and one the recipient would act on by asking an admin for a seat they do
   * not need.
   */
  WORKSPACE_SEAT_CONTENTION: { disposition: "customer", where: "global" },
  ACCOUNT_PASSWORD_PROOF_REQUIRED: { disposition: "customer", where: "global" },
  CONTRACT_MANAGED_CLOSURE: { disposition: "customer", where: "global" },
  OWNER_TARGET_NOT_ACTIVE: { disposition: "customer", where: "global" },
  TERMINATION_OPERATOR_CONTROLLED: { disposition: "customer", where: "global" },
  WORKSPACE_NOT_OPERATING: { disposition: "customer", where: "global" },
  WORKSPACE_SEAT_LIMIT_REACHED: { disposition: "customer", where: "global" },
  WORKSPACE_NOT_FOUND: {
    disposition: "internal",
    why: "Answered only to a platform operator naming a workspace on the entitlement grant routes.",
  },
  // OA-17 — the platform operator's entitlement-exception routes (grant, list,
  // revoke). A customer never reaches them; the operator is shown the route's
  // own sentence through the safe-error path.
  WORKSPACE_NOT_IN_CUSTOMER: {
    disposition: "internal",
    why: "Answered only to a platform operator whose entitlement request named a workspace that does not belong to the customer being administered.",
  },
  ENTITLEMENT_GRANT_NOT_FOUND: {
    disposition: "internal",
    why: "Answered only to a platform operator revoking an entitlement exception that the named workspace does not hold (already revoked).",
  },
  CUSTOMER_NOT_FOUND: {
    disposition: "internal",
    why: "Answered only to a platform operator listing entitlement exceptions for an organization or workspace id that does not exist.",
  },
  // OA-15 / OA-30 / OA-39 — a platform-admin read or action that was not
  // performed because its required audit record could not be written.
  AUDIT_RECORD_UNAVAILABLE: {
    disposition: "internal",
    why: "Answered only to a platform operator (audit export, roster search, media-intelligence dismiss or retry) when the action's own audit record could not be written, so the action was not performed; the operator sees the route's sentence and retries.",
  },
  WORKSPACE_CREATION_NOT_SELF_SERVICE: {
    disposition: "customer",
    where: "global",
  },
  STALE_MEMBERSHIP_GENERATION: { disposition: "customer", where: "global" },
  ILLEGAL_MEMBERSHIP_TRANSITION: { disposition: "customer", where: "global" },
  // PRO-T2-11 / PRO-T2-02 (WS-ORG) — organization member and invitation refusals.
  MEMBERSHIP_ALREADY_REMOVED: { disposition: "customer", where: "global" },
  MEMBERSHIP_NOT_FOUND: { disposition: "customer", where: "global" },
  SELF_ACTION_FORBIDDEN: { disposition: "customer", where: "global" },
  OWNER_ACTION_REQUIRES_OWNER: { disposition: "customer", where: "global" },
  LAST_OWNER_PROTECTED: { disposition: "customer", where: "global" },
  ROLE_CEILING_EXCEEDED: { disposition: "customer", where: "global" },
  INVITE_ALREADY_ACCEPTED: { disposition: "customer", where: "global" },
  INTERNAL_MEMBER: { disposition: "customer", where: "global" },
  OWNERSHIP_TRANSFER_REQUIRED: { disposition: "customer", where: "global" },
  TRANSFER_TARGET_REQUIRED: { disposition: "customer", where: "global" },
  // PRO-T1-18 — leaving while still owning records: the leave control says so.
  OWNED_RECORDS_HANDOVER_REQUIRED: {
    disposition: "customer",
    where: "apps/web/app/(app)/teams/[id]/components/WorkspaceMembersPanel.tsx",
  },
  INVALID_TRANSFER_TARGET: { disposition: "customer", where: "global" },

  // -- Workspace membership (members audit INV-01 / INV-02) ----------------
  MEMBERSHIP_SUSPENDED: { disposition: "customer", where: "global" },
  // Free audit B-03 — an organization re-invite issued before the member's
  // access ended cannot revive it (shared copy in user-facing-errors).
  INVITE_SUPERSEDED: { disposition: "customer", where: "global" },
  // NEW-RG-07-4 / NEW-RG-26-3 (DEC-28) — the inviter can no longer grant the
  // invitation's role (workspace and organization accept; shared copy).
  INVITE_INVITER_AUTHORITY_LOST: { disposition: "customer", where: "global" },
  // Free audit B-16 — the organization accept route's refusals now carry the
  // workspace-invitation codes, so the accept page (web and native) can say
  // which one it was instead of "ask for a new invitation" for all of them.
  INVITE_REVOKED: { disposition: "customer", where: "global" },
  INVITE_EXPIRED: { disposition: "customer", where: "global" },
  INVITE_ALREADY_USED: { disposition: "customer", where: "global" },
  INVITE_EMAIL_MISMATCH: { disposition: "customer", where: "global" },
  ORGANIZATION_NOT_ACCEPTING_MEMBERS: { disposition: "customer", where: "global" },
  ALREADY_WORKSPACE_MEMBER: { disposition: "customer", where: "global" },
  RETENTION_POLICY_GOVERNED: { disposition: "customer", where: "global" },
  // Members audit ACC-01 — Collaboration Team case access.
  COLLABORATION_TEAM_NOT_FOUND: { disposition: "customer", where: "global" },
  CASE_TEAM_ACCESS_NOT_FOUND: { disposition: "customer", where: "global" },
  // Members re-audit AUD-05 — linking a case that already has a workspace.
  CASE_ALREADY_IN_WORKSPACE: { disposition: "customer", where: "global" },

  // -- Workspace lifecycle (members audit LIFE-01/02/07) --------------------
  WORKSPACE_KIND_NOT_DELETABLE: { disposition: "customer", where: "global" },
  WORKSPACE_CLOSURE_REQUIRED: { disposition: "customer", where: "global" },
  WORKSPACE_KIND_NOT_CLOSABLE: { disposition: "customer", where: "global" },
  WORKSPACE_OWNER_REQUIRED: { disposition: "customer", where: "global" },

  // -- Security posture -----------------------------------------------------
  STEP_UP_ENROLLMENT_REQUIRED: { disposition: "customer", where: "global" },
  // 2026-10-28 — the authenticator ladder.
  STEP_UP_METHOD_MISMATCH: { disposition: "customer", where: "global" },
  STEP_UP_HANDOFF_INVALID: {
    disposition: "generic",
    why: "a stale, reused or forged system-browser handoff link; naming which would tell a holder of a leaked link whether it was ever valid",
  },
  HIGH_SECURITY_PREREQUISITES_UNMET: { disposition: "customer", where: "global" },
  GOVERNANCE_CHECK_FAILED: {
    disposition: "generic",
    why:
      "The governance evaluation itself failed, so the platform does not know why " +
      "the action was refused. Inventing a reason would be worse than the bucket.",
  },
  POLICY_NOT_PROVISIONED: { disposition: "customer", where: "global" },

  // -- Stored artifacts (AUD-011) ------------------------------------------
  // A store that did not answer, and one that refused the server: neither is
  // a missing artifact. Worded by THE shared download-failure authority.
  STORAGE_UNAVAILABLE: { disposition: "customer", where: "packages/shared/src/download-failure.ts" },
  STORAGE_ACCESS_FAILED: { disposition: "customer", where: "packages/shared/src/download-failure.ts" },
  ORG_SECURITY_POLICY_NOT_APPLICABLE: {
    disposition: "internal",
    why: "Organization security administration console.",
  },
  SUPPORT_CONTEXT_ENTRY_DENIED: {
    disposition: "internal",
    why: "PROOVRA support break-glass; never rendered to a customer.",
  },
  // OA-13 — staff sent an approver's id (a customer approval is the customer's
  // own act on a request), or asked for an elevated emergency start. The reader
  // is PROOVRA support staff on the platform console, whose form offers neither.
  SUPPORT_ACCESS_CUSTOMER_APPROVAL_REQUIRED: {
    disposition: "internal",
    why: "PROOVRA support console; the form has no approver field, so only a hand-made request meets it.",
  },
  SUPPORT_ACCESS_LEVEL_UNSUPPORTED: {
    disposition: "internal",
    why: "PROOVRA support console; the form offers no access level, so only a hand-made request meets it.",
  },
  // OWN-2 — refused because the grant named neither a customer approver nor a
  // reason none was reachable. Internal for the same reason as its siblings:
  // the reader is PROOVRA support staff on the platform console, never a
  // customer, and the support-access page states the requirement in its own
  // words before the request is made.
  SUPPORT_ACCESS_APPROVER_REQUIRED: {
    disposition: "internal",
    why: "PROOVRA support break-glass; never rendered to a customer.",
  },
  SUPPORT_ACCESS_SCOPE_INVALID: {
    disposition: "internal",
    why: "PROOVRA support break-glass; never rendered to a customer.",
  },
  DESTRUCTION_EVIDENCE_NOT_FOUND: {
    disposition: "generic",
    why: "A 404 from the lifecycle console: the record is gone or out of reach, and saying which would disclose it.",
  },
  DESTRUCTION_REQUEST_NOT_FOUND: {
    disposition: "generic",
    why: "A 404 from the lifecycle console: the request list refreshes, and the status bucket says enough.",
  },

  // -- Rate limiting --------------------------------------------------------
  RATE_LIMITED: { disposition: "customer", where: "global" },
  // F-08 — the API overload gate (middleware/overload-gate.ts): 503 + Retry-After,
  // refused before any work; global copy ("try again in a moment").
  SERVER_BUSY: { disposition: "customer", where: "global" },
  // B1-F-006 (Free-user audit 0ea0) — sign-in could not confirm the account's
  // second-factor requirement, so it signed nobody in (fail closed; retryable).
  SECURITY_CONTEXT_UNAVAILABLE: { disposition: "customer", where: "global" },
  // Report / package generation and recovery (2026-09-26).
  GENERATION_NOT_PERMITTED: { disposition: "customer", where: "global" },
  // ET-SEC-14 — the output policy refuses a regeneration as at first issuance.
  REPORT_BLOCKED_BY_POLICY: { disposition: "customer", where: "global" },
  DERIVATIVE_DOWNLOAD_NOT_PERMITTED: { disposition: "customer", where: "global" },
  // ET-PKG-07 — public verification links.
  VERIFICATION_RECORD_PURGED: { disposition: "customer", where: "global" },
  VERIFICATION_RECORD_WITHDRAWN: { disposition: "customer", where: "global" },
  VERIFICATION_RECORD_TEMPORARILY_UNAVAILABLE: { disposition: "customer", where: "global" },
  VERIFICATION_RECORD_RETAINED: { disposition: "customer", where: "global" },
  // AUD-48 (2026-10-20) — a resolved reference to a record with no recorded seal.
  VERIFICATION_RECORD_NOT_SEALED: { disposition: "customer", where: "global" },
  // AUD-52 / AUD-37 (2026-10-20) — capture-client protocol answers: a checksum
  // sent at record creation, and a declaration for a segment already stated lost.
  PART_LOST: {
    disposition: "internal",
    why: "Capture-client protocol answer: the segment was already stated lost; the native client stops re-declaring it and seals the loss.",
  },
  NEW_VERSION_NO_MATERIAL_CHANGE: { disposition: "customer", where: "global" },
  EVIDENCE_NOT_IN_RETENTION_ARCHIVE: { disposition: "customer", where: "global" },
  ARCHIVE_RESTORE_NOT_PERMITTED: { disposition: "customer", where: "global" },
  ARCHIVE_VIEW_NOT_PERMITTED: { disposition: "customer", where: "global" },
  VERIFICATION_WITHDRAWAL_NOT_PERMITTED: { disposition: "customer", where: "global" },
  NOT_PERMITTED: { disposition: "customer", where: "global" },
  VERIFICATION_LINK_REVOKED: { disposition: "customer", where: "global" },
  VERIFICATION_LINK_EXPIRED: { disposition: "customer", where: "global" },
  VERIFICATION_LINK_EXHAUSTED: { disposition: "customer", where: "global" },
  VERIFICATION_LINKS_NOT_PERMITTED: { disposition: "customer", where: "global" },
  VERIFICATION_LINK_LIMIT_REACHED: { disposition: "customer", where: "global" },
  VERIFICATION_LINK_NOT_ACTIVE: { disposition: "customer", where: "global" },
  RECORD_NOT_SHAREABLE: { disposition: "customer", where: "global" },
  VERIFICATION_LINK_NOT_FOUND: { disposition: "customer", where: "global" },
  LEGACY_LINK_NOT_ACTIVE: { disposition: "customer", where: "global" },
  // The verification page's disclosure (2026-10-18): contextual copy in the
  // one control that changes it.
  DISCLOSURE_CHANGE_NOT_PERMITTED: { disposition: "customer", where: MANAGE_VERIFICATION_PAGE },
  // PRO-E2-03 / DEC-15 — the record panels offer Edit only to the author (viewerCanEdit),
  // so this refusal reaches a browser only from a stale page or a hand-made call.
  AUTHOR_ONLY_EDIT: { disposition: "generic", why: "Edit is offered only to the author; a stale-page refusal reads as the generic failure." },
  // Wire contract D (2026-10-29) — a multi-file original: the page lists and
  // downloads the original files instead of one fragment.
  ORIGINAL_IS_MULTIPART: {
    disposition: "customer",
    where: "apps/web/app/(app)/evidence/[id]/_hooks/useOriginalDownload.ts",
  },
  DISCLOSURE_LOCATION_REQUIRES_CONTENT_PREVIEW: { disposition: "customer", where: MANAGE_VERIFICATION_PAGE },
  DISCLOSURE_POLICY_INVALID: { disposition: "customer", where: MANAGE_VERIFICATION_PAGE },
  DISCLOSURE_RECORD_NOT_CHANGEABLE: { disposition: "customer", where: MANAGE_VERIFICATION_PAGE },
  DISCLOSURE_VERSION_CONFLICT: { disposition: "customer", where: MANAGE_VERIFICATION_PAGE },
  // Review remediation A (2026-11-27) — a coding change based on a superseded
  // field revision; the panel says "Changed in another tab or by another
  // reviewer" and keeps the draft.
  CODING_VALUE_CONFLICT: {
    disposition: "customer",
    where: "apps/web/components/reviewer-experience/ReviewCodingSection.tsx",
  },
  PACKAGE_BLOCKED_BY_POLICY: { disposition: "customer", where: "global" },
  REPORT_BLOCKED_BY_TEMPLATE_POLICY: { disposition: "customer", where: "global" },
  PACKAGE_BLOCKED_BY_TEMPLATE_POLICY: { disposition: "customer", where: "global" },
  IDEMPOTENCY_KEY_REQUIRED: { disposition: "customer", where: "global" },
  IDEMPOTENCY_KEY_INVALID: { disposition: "customer", where: "global" },
  // B3B-F-102 (Free audit 0ea0, residual pass) — an intake-link create retried
  // with the same key but different details. Global copy; the intake wizard
  // also names where the original link is.
  IDEMPOTENCY_KEY_REUSED: { disposition: "customer", where: "global" },
  // An updated report records why it was issued (2026-09-29); the server's
  // message says what to write.
  UPDATED_REPORT_REASON_REQUIRED: { disposition: "customer", where: "global" },
  // Platform operator recovery of a record condition (2026-09-29).
  NOT_A_RECORD_CONDITION: { disposition: "customer", where: "global" },
  RECORD_WORKSPACE_UNRESOLVED: { disposition: "customer", where: "global" },
  CONCURRENCY_LIMITED: { disposition: "customer", where: "global" },
  // B7A-F-006 — the linked replacement after PROOVRA withdrew a signing key.
  KEY_COMPROMISE_REPLACEMENT_NOT_AFFECTED: { disposition: "customer", where: "global" },
  KEY_COMPROMISE_REPLACEMENT_RECORD_SIGNATURE_NOT_REPLACEABLE: { disposition: "customer", where: "global" },
  KEY_COMPROMISE_REPLACEMENT_NO_TRUSTWORTHY_SIGNER: { disposition: "customer", where: "global" },
  KEY_COMPROMISE_REPLACEMENT_NOT_REQUESTED: { disposition: "customer", where: "global" },
  KEY_COMPROMISE_REPLACEMENT_OTHER_REQUEST_ACTIVE: { disposition: "customer", where: "global" },
  VERIFICATION_ACCESS_STATE_NOT_CHANGEABLE: { disposition: "customer", where: "global" },
  KEY_COMPROMISE_REPLACEMENT_ATTEMPTS_EXHAUSTED: { disposition: "customer", where: "global" },
  KEY_COMPROMISE_REPLACEMENT_NOT_FOUND: {
    disposition: "generic",
    why: "A 404 for a record the caller cannot see; saying more would confirm the record exists.",
  },
  OUTPUT_ACTION_UNAVAILABLE: { disposition: "customer", where: "global" },
  AI_CHAT_RATE_LIMITED: { disposition: "customer", where: "global" },
  AI_CHAT_TIMEOUT: { disposition: "customer", where: "global" },
  AI_WORKSPACE_POLICY_DENIED: { disposition: "customer", where: "global" },

  // -- Evidence lifecycle ---------------------------------------------------
  EVIDENCE_NOT_LOCKED: { disposition: "customer", where: "global" },
  EVIDENCE_INTEGRITY_FAILED: { disposition: "customer", where: "global" },
  FINALIZE_BLOCKED_BY_UPLOAD_SESSION: { disposition: "customer", where: "global" },
  VERIFICATION_TEMPORARILY_UNAVAILABLE: { disposition: "customer", where: "global" },
  VERIFICATION_POLICY_BLOCKED: { disposition: "customer", where: "global" },
  SIGNING_KEY_MISSING: { disposition: "customer", where: "global" },
  INSUFFICIENT_CREDITS: { disposition: "customer", where: "global" },
  STORAGE_LIMIT_REACHED: { disposition: "customer", where: "global" },
  // Free-user audit 0ea0 (integration fix-up 2026-11-16) — codes added by the
  // remediation batch.
  // B5A-F-11 — Lock on a trashed/destroyed record (409, flat body).
  EVIDENCE_NOT_LOCKABLE: { disposition: "customer", where: "apps/web/lib/evidence/lock-refusal.ts" },
  // B6-F-45 / B6-F-48 — the AI quick run analyses only text extracted from the record.
  EVIDENCE_TEXT_UNVERIFIED: { disposition: "customer", where: "apps/web/components/intelligence/ProviderBudgetPanel.tsx" },
  EVIDENCE_TEXT_MISMATCH: { disposition: "customer", where: "apps/web/components/intelligence/ProviderBudgetPanel.tsx" },
  DEEP_LINK_TYPE_UNSUPPORTED: {
    disposition: "internal",
    why:
      "B2A-F-07 — POST /v1/deep-link/resolve answers 422 for a resource family with no id-bearing page. " +
      "The web chokepoint (useDeepLinkNavigation) only asks the resolver for the record routes " +
      "parseDeepLinkTarget recognises and opens every other path as a plain in-app navigation, so " +
      "a person never sees this refusal.",
  },
  CAPTURE_SESSION_NOT_EDITABLE: { disposition: "customer", where: "global" },
  DERIVATIVE_DOWNLOADED: {
    disposition: "internal",
    why: "An outcome code on a successful download, not a failure.",
  },

  // -- Public external intake ----------------------------------------------
  INVALID_OR_EXPIRED_LINK: { disposition: "customer", where: PUBLIC_INTAKE },
  LINK_NO_LONGER_AVAILABLE: { disposition: "customer", where: PUBLIC_INTAKE },
  LINK_ALREADY_SUBMITTED: { disposition: "customer", where: PUBLIC_INTAKE },
  CONSENT_REQUIRED: { disposition: "customer", where: PUBLIC_INTAKE },
  CONSENT_INVALID: { disposition: "customer", where: PUBLIC_INTAKE },
  SESSION_TERMINAL: { disposition: "customer", where: PUBLIC_INTAKE },
  SESSION_NOT_OPEN_FOR_UPLOAD: { disposition: "customer", where: PUBLIC_INTAKE },
  SESSION_NOT_FOUND: { disposition: "customer", where: PUBLIC_INTAKE },
  MAX_FILES_REACHED: { disposition: "customer", where: PUBLIC_INTAKE },
  // ET-INT-06 — the link's IP allowlist / per-submission byte cap.
  LINK_NOT_AVAILABLE_FROM_THIS_NETWORK: { disposition: "customer", where: PUBLIC_INTAKE },
  SUBMISSION_TOO_LARGE: { disposition: "customer", where: PUBLIC_INTAKE },
  // ET-INT-10 — the integrations API answers an unusable API key; its callers
  // are API-key clients, never the web frontend.
  UNAUTHORIZED: {
    disposition: "internal",
    why: "Integrations API (API-key clients) only; no browser surface calls it.",
  },
  MIME_TYPE_NOT_ALLOWED: { disposition: "customer", where: PUBLIC_INTAKE },
  // PRO-078 — also sent by the authenticated part upload now; global copy.
  FILE_VALIDATION_BLOCKED: { disposition: "customer", where: "global" },
  // F-03 (Free-user audit 2026-11-13) — also sent by the authenticated part
  // presign when an issued index is asked for another file; global copy (the
  // public intake page keeps its own sentence).
  PART_INDEX_TAKEN: { disposition: "customer", where: "global" },
  // F-03 — a changed-selection Finish that lost the race with the earlier
  // attempt's seal; global copy.
  CAPTURE_ALREADY_FINISHED: { disposition: "customer", where: "global" },
  // F-04 (audit of 4d9b78963) — the record's stored files changed between the
  // two short sealing transactions (twice); nothing sealed or charged. Thrown by
  // the completion service; global copy ("finish again").
  EVIDENCE_COMPLETION_INPUTS_CHANGED: { disposition: "customer", where: "global" },
  // F-04 — a draft discard that lost three consecutive races with a Finish
  // rebinding the draft. The web discard is fire-and-forget (logged, never
  // shown); the next discard simply retries.
  CAPTURE_SESSION_BUSY: {
    disposition: "internal",
    why: "Answered only to the Capture draft discard, which never displays its error; a later discard retries.",
  },
  PART_NOT_UPLOADED: { disposition: "customer", where: PUBLIC_INTAKE },
  // PRO-I1-02 — files staged and left past the 24 h reservation window.
  SUBMISSION_EXPIRED: { disposition: "customer", where: PUBLIC_INTAKE },
  SUBMITTER_IDENTITY_INVALID: { disposition: "customer", where: PUBLIC_INTAKE },
  SUBMISSION_NOT_READY: { disposition: "customer", where: PUBLIC_INTAKE },
  SUBMIT_FAILED: { disposition: "customer", where: PUBLIC_INTAKE },
  TRANSITION_NOT_ALLOWED: { disposition: "customer", where: PUBLIC_INTAKE },
  LOCATION_REQUIRED: { disposition: "customer", where: PUBLIC_INTAKE },
  INVALID_LOCATION_BODY: { disposition: "customer", where: PUBLIC_INTAKE },
  INTAKE_MODE_MISMATCH: { disposition: "customer", where: PUBLIC_INTAKE },
  /*
   * The public face of a commercial refusal, and the reason it is CONTEXTUAL
   * rather than global: the authenticated codes above name the plan, the
   * allowance and the remedy, and every one of those facts belongs to the
   * receiving organization. The contributor holds a link and nothing else, so
   * this surface says what is true for them — the intake cannot take files,
   * their file is fine, talk to the sender — and the commercial detail stays
   * on the sender's side of the boundary.
   */
  INTAKE_NOT_ACCEPTING_EVIDENCE: {
    disposition: "customer",
    where: PUBLIC_INTAKE,
  },
  /*
   * AUD-36 (2026-10-20) — every remaining use of the link is held by a
   * submission in progress. The contributor is told to try later or contact
   * the sender; nothing about the other submissions is disclosed.
   */
  LINK_IN_USE: {
    disposition: "customer",
    where: PUBLIC_INTAKE,
  },
  /*
   * UC-ARCH-005 — an OWNER byte write or finalize aimed at a record that
   * receives files only through its intake submission. No product control
   * offers that action on an intake record, so only a stale or crafted client
   * reaches it; the status bucket is the right answer for that client.
   */
  INTAKE_SUBMISSION_REQUIRED: {
    disposition: "generic",
    why: "Only a stale or crafted client issues an owner write against an intake-bound record; no product control offers it.",
  },
  INTAKE_LINK_BLOCKED_BY_POLICY: {
    disposition: "internal",
    why: "The machine-to-machine integrations API; the caller is a program.",
  },

  // -- Commercial -----------------------------------------------------------
  TEAM_PLAN_REQUIRED: { disposition: "customer", where: "global" },
  /*
   * The evidence-record allowance. Global copy: the same three codes reach
   * Capture, the mobile ingest and any other authenticated creation surface,
   * and the sentence does not change with where you are standing.
   */
  EVIDENCE_RECORD_LIMIT_REACHED: { disposition: "customer", where: "global" },
  FREE_LIMIT_REACHED: { disposition: "customer", where: "global" },
  PLAN_LAPSED_ALLOWANCE_EXHAUSTED: { disposition: "customer", where: "global" },
  EVIDENCE_RECORD_MONTHLY_LIMIT_REACHED: {
    disposition: "customer",
    where: "global",
  },
  INSUFFICIENT_EVIDENCE_CREDITS: { disposition: "customer", where: "global" },
  SUBSCRIPTION_NOT_FOUND: { disposition: "customer", where: "global" },
  SUBSCRIPTION_ALREADY_ACTIVE: { disposition: "customer", where: "global" },
  CHECKOUT_REQUIRED: { disposition: "customer", where: "global" },
  CANCELLATION_REQUIRED: { disposition: "customer", where: "global" },
  PROVIDER_CANCELLATION_FAILED: { disposition: "customer", where: "global" },
  STORAGE_ADDON_NOT_FOUND: { disposition: "customer", where: "global" },
  STORAGE_ADDON_NOT_LINKED: { disposition: "customer", where: "global" },
  // BILLING (2026-09-28) — a storage checkout refused because a PayPal storage
  // approval is already open, or because the offer's currency changed since
  // the page loaded. Both carry a customer sentence the page shows as given.
  PAYPAL_STORAGE_APPROVAL_PENDING: { disposition: "customer", where: "global" },
  STORAGE_ADDON_CURRENCY_MISMATCH: { disposition: "customer", where: "global" },
  // BILLING DECISIONS (2026-10-31, D1) — a downgrade that drops storage, answered
  // before the provider is asked, with its own Billing copy.
  PLAN_CHANGE_ENDS_STORAGE: {
    disposition: "customer",
    where: "apps/web/app/(app)/billing/_sections/billingMessages.ts",
  },
  // BILLING REMEDIATION (2026-10-30, AUD-23) — a PayPal return naming an id this
  // server never stored for this person, refused before PayPal is asked.
  PAYPAL_ORDER_NOT_FOUND: {
    disposition: "generic",
    why: "A 404 for an id taken from a URL: saying more would confirm whether it exists. lib/billing/paypal-return.ts answers by status, and the code itself is never rendered.",
  },
  PAYPAL_SUBSCRIPTION_NOT_FOUND: {
    disposition: "generic",
    why: "A 404 for an id taken from a URL: saying more would confirm whether it exists. lib/billing/paypal-return.ts answers by status, and the code itself is never rendered.",
  },
  // BILLING PAYPAL INTEGRITY (2026-09-28) — a re-check refused because one is
  // already running for the account.
  RECONCILE_IN_PROGRESS: {
    disposition: "internal",
    why: "reconcileAccount (lib/api/billing-accounts.ts) maps this 409 to outcome BUSY and the page shows its own sentence (\"Nothing new was checked\"); the code itself is never rendered.",
  },
  LEGACY_ONE_TIME_ADDON_NOT_CANCELLABLE: {
    disposition: "customer",
    where: "global",
  },

  // -- Bounded domain refusals (Batch C) ------------------------------------
  // Service-emitted DomainErrors the central handler answers verbatim; the
  // coverage test holds each one to the service that throws it.
  EVIDENCE_RELATIONSHIP_SELF_LINK: { disposition: "customer", where: "global" },
  PAYMENTS_UNAVAILABLE: { disposition: "customer", where: "global" },
  // F-15 / A2-11 — the plan's API key allowance refused a NEW key. Sent
  // lowercase (`api_key_limit_reached`, matched case-insensitively); the
  // Integrations page also words it from `details.limit`.
  API_KEY_LIMIT_REACHED: { disposition: "customer", where: "global" },
  LEGAL_POLICY_VERSION_NOT_CURRENT: { disposition: "customer", where: "global" },
  // A1-06 — the server-wide terms gate; apiFetch also re-opens the acceptance step.
  LEGAL_REACCEPT_REQUIRED: { disposition: "customer", where: "global" },
  LIFECYCLE_DESTRUCTION_REQUIRES_REVIEW: {
    disposition: "internal",
    why: "Answered only by the admin lifecycle override, which no product surface calls; destruction is offered through destruction reviews.",
  },
  EXPORT_SNAPSHOT_CURSOR_INVALID: { disposition: "customer", where: "global" },
  CERTIFICATION_ALREADY_ATTESTED: { disposition: "customer", where: "global" },
  CERTIFICATION_STATEMENT_MISSING: { disposition: "customer", where: "global" },
  CERTIFICATION_STATEMENT_CHANGED: { disposition: "customer", where: "global" },
  ATTESTATION_REVOKE_ATTESTOR_ONLY: { disposition: "customer", where: "global" },
  CAPTURE_WINDOW_EXPIRED: { disposition: "customer", where: "global" },
  DESTINATION_NOT_IN_WORKSPACE: { disposition: "customer", where: "global" },
  WEBHOOK_ENDPOINT_URL_INVALID: { disposition: "customer", where: "global" },
  WEBHOOK_ENDPOINT_EVENTS_INVALID: { disposition: "customer", where: "global" },
  WEBHOOK_ENDPOINT_EVENT_UNKNOWN: { disposition: "customer", where: "global" },
  SCIM_TOKEN_ROTATE_CONFLICT: { disposition: "customer", where: "global" },
  // PV-OD-012 — a domain write whose step-up has no workspace to be made in
  // is refused, never waved through; the copy names the one remedy.
  STEP_UP_WORKSPACE_REQUIRED: { disposition: "customer", where: "global" },
  // PV-API-002 — refused when an API caller sends a phone-factor kind to the
  // authenticator-app enrolment route. The product's own screens enrol phones
  // through the contact-factor route and never send it.
  MFA_ENROLL_WRONG_ROUTE: {
    disposition: "internal",
    why: "Raised only for an API caller that sends kind SMS/WHATSAPP to the authenticator-app enrolment route; no product screen sends it — phone enrolment calls the contact-factor route.",
  },

  // -- Feature availability -------------------------------------------------
  FEATURE_DISABLED: { disposition: "customer", where: "global" },
  INTEGRATIONS_DISABLED: {
    disposition: "internal",
    why:
      "An operator-side feature flag on the integrations surface. It is returned " +
      "identically to every role including the owner, so it is not an " +
      "authorization signal and there is no customer decision behind it.",
  },
  NOT_PUBLISHED: {
    disposition: "internal",
    why: "Reviewer criteria authoring; an operator console.",
  },
  INTEGRATION_UPLOADS_RETIRED: {
    disposition: "internal",
    why: "A retired machine-to-machine integrations endpoint; the caller is a program.",
  },
  API_KEYS_LEGACY_RETIRED: {
    disposition: "internal",
    why: "A retired endpoint answering a legacy client, not a person.",
  },
  PERSONAL_SECURITY_LEGACY_RETIRED: {
    disposition: "internal",
    why: "A retired endpoint answering a legacy client, not a person.",
  },
  INVITE_PENDING_WITH_DIFFERENT_ROLE: { disposition: "customer", where: "global" },
  VERIFICATION_LINK_LIFETIME_INVALID: { disposition: "customer", where: "global" },
  ORGANIZATION_IDENTITY_ADMIN_REQUIRED: { disposition: "customer", where: "global" },
  // Members audit DOM-13 — one live connection per provider per Organization.
  // Answered by the SSO connections console, the only surface that creates or
  // activates a connection.
  SSO_CONNECTION_EXISTS: { disposition: "customer", where: SSO_CONNECTIONS },
  SSO_NATIVE_CODE_INVALID: { disposition: "customer", where: NATIVE_SSO },
  SSO_SIGN_IN_REFUSED: { disposition: "customer", where: NATIVE_SSO },
  // IDENT-020 — the native SAML exchange fails closed when the MFA check errors,
  // as the web ACS does; the app asks the person to start again.
  SSO_TEMPORARILY_UNAVAILABLE: { disposition: "customer", where: NATIVE_SSO },
  INVALID_INPUT: {
    disposition: "internal",
    why:
      "MOBILE-002 native SSO handoff only: the S256 code challenge and the code verifier are " +
      "computed by the mobile app, never typed by a person; the app still maps it to its input message.",
  },
  // IDENT-008 — mandatory SSO with no working way in, the administrator's own
  // included. The policy editor says what to do instead.
  SSO_REQUIRED_NO_ACTIVE_CONNECTION: {
    disposition: "customer",
    where: "apps/web/components/organizations/OrganizationSecurityPolicyEditor.tsx",
  },
  SSO_REQUIRED_ACTOR_NOT_SIGNED_IN_WITH_SSO: {
    disposition: "customer",
    where: "apps/web/components/organizations/OrganizationSecurityPolicyEditor.tsx",
  },
  SSO_REQUIRED_POLICY_EDIT_NEEDS_SSO: {
    disposition: "customer",
    where: "apps/web/components/organizations/OrganizationSecurityPolicyEditor.tsx",
  },
  SCIM_GROUP_PROJECTION_EXISTS: { disposition: "customer", where: "global" },
  SCIM_GROUP_PROJECTION_WORKSPACE_NOT_ELIGIBLE: { disposition: "customer", where: "global" },
  SCIM_GROUP_PROJECTION_NO_DIRECTORY: { disposition: "customer", where: "global" },
  DELEGATED_ADMIN_TIERS_RETIRED: { disposition: "customer", where: "global" },
  VERIFICATION_LINK_NOT_RENEWABLE: { disposition: "customer", where: "global" },
  PUBLIC_VERIFY_BLOCKED_BY_POLICY: { disposition: "customer", where: "global" },
  external_review_originals_not_released: { disposition: "customer", where: "global" },
  EVIDENCE_TOO_LARGE: { disposition: "customer", where: "global" },
  UPLOAD_SIZE_REQUIRED: { disposition: "customer", where: "global" },
  EVIDENCE_NOT_WRITABLE: { disposition: "customer", where: "global" },
  WORKFLOW_INSTANCE_NOT_FOUND: {
    disposition: "generic",
    why:
      "Anti-enumeration: a workflow instance that does not exist and one bound to a restricted case the caller cannot see (PRO-046) answer the same 404, so saying more would confirm the record exists.",
  },
  ORIGINAL_DOWNLOAD_BLOCKED_BY_POLICY: { disposition: "customer", where: "global" },
  EXTERNAL_REVIEW_GRANT_NOT_FOUND: { disposition: "customer", where: "global" },
  EXTERNAL_REVIEW_GRANT_LIFETIME_INVALID: { disposition: "customer", where: "global" },
  EXTERNAL_REVIEW_GRANT_NOT_RENEWABLE: { disposition: "customer", where: "global" },
  // PRO-R1-03 — a bulk invitation that asks for SSO is refused with the server's sentence.
  EXTERNAL_REVIEW_SSO_NOT_SUPPORTED: { disposition: "customer", where: "global" },
  INVITE_NOT_FOUND: {
    disposition: "generic",
    why:
      "DELIBERATELY VAGUE, and the vagueness is the feature. This is the one " +
      "answer `POST /v1/teams/invites/lookup` and the accept path both give " +
      "for a token that does not resolve — unknown, malformed, or never " +
      "issued — so the response cannot be used to test whether an " +
      "invitation, a workspace or an organization exists. The public " +
      "invitation page renders it as 'This invitation link isn't available' " +
      "with no context block at all, which is the same surface a genuinely " +
      "malformed token gets without a request being sent. Specific copy here " +
      "would turn the endpoint into an enumeration oracle.",
  },
  COLLABORATION_TEAM_INVITE_RETIRED: {
    disposition: "internal",
    why:
      "A retired endpoint answering a legacy client, not a person. There is " +
      "ONE invitation authority now — into the WORKSPACE, where acceptance " +
      "claims a seat — and a group is filled by assigning people who already " +
      "hold one. No surface offers this action, so the only caller left is a " +
      "stale client or a direct API call.",
  },
  COLLABORATION_TEAM_NOTIFICATIONS_RETIRED: {
    disposition: "internal",
    why:
      "A retired second reader answering a legacy client, not a person. Team " +
      "notifications are read in the Inbox, which reads the same rows and " +
      "marks the same read state; two surfaces over one column presented as " +
      "two inboxes with two unread counts.",
  },
  COLLABORATION_TEAM_PREFERENCES_RETIRED: {
    disposition: "internal",
    why:
      "A retired third preference store answering a legacy client, not a " +
      "person. Notification preferences live in Settings; a per-team store " +
      "with no stated precedence against workspace and organization policy " +
      "is a store nobody can trust.",
  },
  COLLABORATION_TEAM_GUESTS_RETIRED: {
    disposition: "internal",
    why:
      "A retired operation answering a legacy client, not a person. Guest " +
      "invitation wrote a row and granted nothing — no email was sent and no " +
      "read path consulted the table — so the surface was removed and " +
      "external reviewers are granted access by the external-review " +
      "authority. Since 2026-09-16 the guest list and revoke routes answer " +
      "the same typed 410; stored rows are untouched.",
  },
  // -- Retired to typed 410 tombstones on 2026-09-16 ------------------------
  // Each is answered only to a stale client or a direct API call: no web or
  // mobile surface calls the route that emits it.
  // PRO-K2-19 — activity/v2 had no client; it answers only a direct call.
  COLLABORATION_TEAM_ACTIVITY_V2_RETIRED: {
    disposition: "internal",
    why: "A retired read answering a direct API call: no web or native surface ever called it; the team activity feed is the read.",
  },
  COLLABORATION_TEAM_ACCESS_REVIEW_RETIRED: {
    disposition: "internal",
    why:
      "A retired operation answering a legacy client, not a person. Group " +
      "access reviews recorded decisions and enforced none of them; the panel " +
      "and its client were removed on 2026-09-06, and enforced reviews run on " +
      "the workspace and in Governance.",
  },
  COLLABORATION_THREAD_CONTRIBUTORS_RETIRED: {
    disposition: "internal",
    why:
      "A retired operation answering a legacy client, not a person. A " +
      "contributor grant on a discussion thread let nobody read or reply, " +
      "and no surface ever offered it.",
  },
  COLLABORATION_THREAD_SUBSCRIPTIONS_RETIRED: {
    disposition: "internal",
    why:
      "A retired operation answering a legacy client, not a person. " +
      "Subscribing to a thread changed no notification, and no surface ever " +
      "offered a Watch control.",
  },
  WORKFLOW_TEMPLATE_AUTHORING_RETIRED: {
    disposition: "internal",
    why:
      "A retired operation answering a legacy client, not a person. Workflow " +
      "templates are platform-managed; the Workflows page is read-only and no " +
      "surface ever created, edited or archived a template.",
  },
  WORKFLOW_INSTANCE_MUTATION_RETIRED: {
    disposition: "internal",
    why:
      "A retired operation answering a legacy client, not a person. The " +
      "Phase 22 workflow-instance lifecycle actions (create, submit, map " +
      "evidence, assign, approve, request changes, cancel) had no surface; " +
      "they live in Reviewer Operations.",
  },
  BILLING_SUBSCRIPTION_READ_RETIRED: {
    disposition: "internal",
    why:
      "A retired read answering a legacy client, not a person. No surface read " +
      "it; billing is read through the gated account projection.",
  },
  EVIDENCE_BYTES_MISMATCH: {
    disposition: "internal",
    why:
      "D62 — POST /v1/intelligence/evidence/:evidenceId/run/bytes refusing bytes " +
      "that do not hash to the stored evidence. No web or mobile surface calls " +
      "that route; product re-runs go through the media-intelligence run.",
  },
  EVIDENCE_BYTES_UNVERIFIED: {
    disposition: "internal",
    why:
      "D62 — the same route refusing a URL or bytes it has no recorded hash to " +
      "check against. No web or mobile surface calls it.",
  },
  CASE_WORKSPACE_READ_RETIRED: {
    disposition: "internal",
    why:
      "A retired read answering a legacy client, not a person. No surface read " +
      "it; every case surface reads the matter workspace.",
  },
  INTAKE_SESSION_TRANSITION_RETIRED: {
    disposition: "internal",
    why:
      "A retired operation answering a legacy client, not a person. The intake " +
      "page never moved a session's state directly; it submits (ET-INT-01).",
  },
  EXCHANGE_PACKAGE_MANUAL_READY_RETIRED: {
    disposition: "internal",
    why:
      "A retired operation answering a legacy client, not a person. No surface " +
      "marked packages ready; the package builder does, and people request a build.",
  },
  INTELLIGENCE_ENQUEUE_RETIRED: {
    disposition: "internal",
    why:
      "A retired operation answering a legacy client, not a person. No surface " +
      "queued intelligence jobs; re-runs go through the media-intelligence run.",
  },
  // Coding templates (2026-12-01) — custom template authoring is offered again
  // (the CODING_SCHEMA_CREATE_RETIRED / _PUBLISH_RETIRED tombstones are gone).
  // Each refusal is said in the words of the editor that caused it.
  CODING_SCHEMA_INVALID: { disposition: "customer", where: CODING_SCHEMAS },
  CODING_SCHEMA_SLUG_TAKEN: { disposition: "customer", where: CODING_SCHEMAS },
  CODING_SCHEMA_DRAFT_EXISTS: { disposition: "customer", where: CODING_SCHEMAS },
  CODING_SCHEMA_NOT_DRAFT: { disposition: "customer", where: CODING_SCHEMAS },
  CODING_SCHEMA_DRAFT_CONFLICT: { disposition: "customer", where: CODING_SCHEMAS },
  CODING_SCHEMA_ALREADY_ARCHIVED: { disposition: "customer", where: CODING_SCHEMAS },
  CODING_SCHEMA_REVISION_REQUIRED: {
    disposition: "internal",
    why:
      "Answers a publish that names no draft revision (review L-1, 2026-12-01). " +
      "The template editor always sends the revision it loaded " +
      "(publishCodingTemplate), so a customer cannot produce it.",
  },
  CODING_SCHEMA_SLUG_INVALID: {
    disposition: "internal",
    why:
      "Answers a malformed install request, not a person (closure follow-up, " +
      "2026-11-30). The schemas page sends only names from the shared default " +
      "catalog (CODING_SCHEMA_DEFAULT_SLUGS), so a customer cannot produce it.",
  },
  SIMILARITY_RECONCILE_RETIRED: {
    disposition: "internal",
    why:
      "A retired operation answering a legacy client, not a person. " +
      "On-demand similarity reconciliation had no surface; duplicate review " +
      "reads the media graph.",
  },
  TRUST_ARTICLE_REVIEW_FLAG_RETIRED: {
    disposition: "internal",
    why:
      "A retired operation answering a legacy client, not a person. The " +
      "manual needs-review flag was overwritten by the next drift scan and " +
      "no surface ever offered it.",
  },
  NL_SEARCH_RETIRED: {
    disposition: "internal",
    why:
      "A retired operation answering a legacy client, not a person. The " +
      "plain-language search card was withdrawn and its component deleted; " +
      "Search is the one discovery surface.",
  },
  WORKFLOW_INSTANCE_REINDEX_RETIRED: {
    disposition: "internal",
    why:
      "A retired operator operation answering a legacy client, not a person. " +
      "It served only the deprecated workflow-instance record family and had " +
      "no caller.",
  },

  // -- Operator / platform-admin only --------------------------------------
  HEALTH_SNAPSHOT_UNAVAILABLE: {
    disposition: "internal",
    why: "Platform telemetry console.",
  },
  METRICS_SCRAPE_TOKEN_TOO_WEAK: {
    disposition: "internal",
    why: "A deployment configuration refusal, read by an operator.",
  },
  REVIEWER_OPS_CRON_SECRET_NOT_CONFIGURED: {
    disposition: "internal",
    why: "A cron endpoint; the caller is a scheduler.",
  },
  DEPARTMENT_MEMBERSHIP_GRANTED: {
    disposition: "internal",
    why: "A governance outcome code, not a failure.",
  },
  DEPARTMENT_MEMBERSHIP_REVOKED: {
    disposition: "internal",
    why: "A governance outcome code, not a failure.",
  },
  POLICY_EVALUATED: {
    disposition: "internal",
    why: "A governance outcome code, not a failure.",
  },
  REVIEW_OPENED: {
    disposition: "internal",
    why: "An external-portal outcome code, not a failure.",
  },
  GRANT_RESENT: {
    disposition: "internal",
    why: "An external-portal outcome code, not a failure.",
  },

  // -- Evidence Exchange ----------------------------------------------------
  // D59 — "Build again" on a package that is no longer DRAFT (already
  // building, built, delivered or revoked). The Exchange page says so.
  EXCHANGE_PACKAGE_NOT_DRAFT: { disposition: "customer", where: EXCHANGE },

  // -- Genuine server faults ------------------------------------------------
  INTERNAL_ERROR: {
    disposition: "generic",
    why:
      "An unexpected fault. The platform does not know what happened, so the only " +
      "honest answer is the generic retry line; the request id carries the detail " +
      "to support.",
  },
  INTERNAL_SERVER_ERROR: {
    disposition: "generic",
    why: "As INTERNAL_ERROR.",
  },
  EXTERNAL_DISCLOSURE_NOT_ISSUED: {
    disposition: "generic",
    why:
      "The Artifacts tab offers the external disclosure download only for a version that has one " +
      "(package.externalDisclosure), and says so for an older version; the 409 reaches only a " +
      "stale client, which the generic line answers honestly.",
  },
  PACKAGE_NOT_FOUND: {
    disposition: "generic",
    why:
      "Anti-enumeration 404 of the public package record: an unknown and a malformed id answer " +
      "the same. The /verify/package page renders its own not-found state from the status.",
  },
};

/** Every code the registry has an explicit decision for. */
export function classifiedErrorCodes(): string[] {
  return Object.keys(ERROR_CODE_DISPOSITIONS).sort();
}
