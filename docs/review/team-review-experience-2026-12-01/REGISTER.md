# Team Review experience register (2026-12-01)

This register covers the change set on `team/review-experience` (base `f84da9870`). It continues from
the closure register `docs/review/team-closure-2026-11-29/REGISTER.md`. It is not a restarted audit.

Sources: the diagnosis notes (auth, coding, copilot, escalations, unverified items, CI), the
implementation notes for each area, and one independent review of the uncommitted tree (findings M-1,
L-1 to L-5; no High finding).

**Classification:** defect · misleading presentation · product-rule conflict · setup prerequisite ·
unverified suspicion.

**Status:**
- **FIXED:** implemented in the working tree, with the test named.
- **PINNED:** behaviour was already correct; tests now hold it.
- **UNREACHABLE+INVARIANT:** the suspected state cannot arise for supported data; invariant tests added.
- **NOT DONE:** not implemented; the reason is in `LIMITATIONS.md`.

**General facts for every entry:**
- Nothing is committed. No schema migration.
- `pnpm audit:architecture` has not been run on this tree. `services/` sources and route files changed,
  so the audit outputs must be regenerated before CI.
- Most integration runs ended with exit code 1 from the tracked-tree guard. The guard named files that
  other agents were editing at the same time. The tests in those runs succeeded. A clean run on the
  final tree is part of "CI and release" below.
- Counts are written as N/N. "Before-fix failure shown" appears only where a run against the old code
  was recorded.
- Infra for API integration: PostgreSQL (testcontainers), Redis 127.0.0.1:56379, MinIO 127.0.0.1:59000.

---

## A. Review settings: saving the policy

### P-1: saving Review settings needed an enrolled second factor

- **Class:** product-rule conflict + defect.
- **Root cause:**
  - `services/api/src/routes/reviewer-ops.routes.ts` (sla-policy POST) called
    `requireStepUpForSensitiveAction` with purpose `GOVERNANCE_POLICY_UPDATE` unconditionally.
  - That purpose accepted only TOTP, SMS or WhatsApp (`packages/shared/src/identity-security.ts`,
    `STEP_UP_PURPOSE_FACTOR_POLICY`). A Team owner with no factor could not save at all.
  - The panel (`ReviewerSlaPolicyPanel.tsx`) turned Save into "Set up two-factor to save".
- **Implementation:**
  - New step-up method `PRIMARY_REAUTH` on the existing `StepUpChallenge` row. It is not a factor kind.
  - One eligibility rule in `services/api/src/services/identity-security/step-up-primary-reauth.ts`,
    run at start, at check and again at spend:
    1. the (purpose, resource) pair is allowed (see P-7);
    2. the workspace is not a CUSTOMER (Enterprise) Organization;
    3. no MFA policy applies;
    4. the user holds no factor accepted for the purpose;
    5. the request's own session is valid and its risk decision is ALLOW.
  - Proofs: the account password (one attempt per challenge, shared per-user limiter, fail closed), or
    "Sign in again" through the existing T-029 window (no logout). A session minted by a real sign-in
    5 minutes ago or less is approved at start. A token refresh is not proof.
  - Challenge TTL at most 5 minutes; single use; bound to user, workspace, Organization, session hash,
    purpose and resource.
  - `StepUpModal.tsx` gains a "Confirm it's you" state (password field, "Sign in again instead").
  - Enterprise, any MFA policy and elevated session risk keep the factor path.
- **Acceptance test:** `services/api/test/team-policy-primary-reauth.integration.test.ts` 19/19 (15
  cases first, 4 added for M-1 and L-5). Covers the happy path with readback, replay, wrong password,
  expiry, cancel, other session/user/workspace/purpose/resource, cross-tenant, MEMBER/VIEWER refused,
  Enterprise and ADMINS_ONLY refused at start and spend, elevated risk, TOTP owner keeps the factor path,
  forged row refused, all six review/external purposes refused.
  Updated suites (calibration, workspace binding, team-closure, lifecycle): 4 files, 58/58.
  Shared `step-up-primary-reauth` + `review-step-up-policy`: 9/9.
  Web render: 7 files 61/61; new `review-settings-primary-reauth.render.test.tsx` 8/8.
  Before-fix failure shown: with the old `step-up.service.ts`, start answered 403
  `STEP_UP_ENROLLMENT_REQUIRED` (log `auth-before-primary-reauth.log`).
- **Limitations:** no in-dialog Google/Apple id_token proof; Google/Apple users use "Sign in again".
  The sign-in-again window is render-tested only (server half integration-tested). No browser run.
- **Status: FIXED.**

### P-2 (§2.1): edit mode came from the role table, not the server

- **Class:** defect.
- **Root cause:** `apps/web/app/(app)/review/settings/page.tsx` computed `canEdit` with
  `roleHasPermission(role, "governance.policy.manage")`. The server uses effective capabilities (role,
  legacy grants, delegated scopes, membership status, plan). The two could disagree in both directions.
- **Implementation:** GET `/v1/reviewer-ops/sla-policy` returns `viewer` (`canManage`, verification,
  accepted factors, reauth methods, enrolment reason) from the same eligibility function. The panel uses
  `viewer.canManage`; the role value is only the loading / older-API fallback. Read-only mode shows a
  reason banner.
- **Acceptance test:** render `review-settings-primary-reauth` (canManage=false is read-only with the
  reason); integration MEMBER/VIEWER cases (GET read-only, save refused even with a valid reauth).
- **Limitations:** a legacy-grant MEMBER fixture (diagnosis test 10) was not built.
- **Status: FIXED.**

### P-3 (§2.2): step-up labels and accepted-factor copy were wrong

- **Class:** misleading presentation.
- **Root cause:**
  - Panel and enrolment refusal (`identity-security.routes.ts`) said a passkey, security key or
    "your organization's sign-in" counts. For every review purpose and for the save, only an
    authenticator app or a verified phone counts.
  - The client `hasMfa` check counted any active factor, passkeys included, so Save was offered and then
    refused.
  - The "Approving" flag also governs upholding a decision when adjudicating; the headline hid that.
  - "Saving these settings always needs a second factor" became false with P-1.
- **Implementation:** accepted-factor copy is generated from the purpose policy
  (`stepUpAcceptedFactorPhrase`, `stepUpEnrollmentSentence`); the client `hasMfa` gate is removed;
  the flag is relabelled "Approving, or upholding a decision when adjudicating" (behaviour unchanged);
  the "always" sentences are generated from the eligibility answer. The enrolment link return path is
  validated as a same-origin path.
- **Acceptance test:** render `review-settings-primary-reauth` (passkey-only owner routed to reauth with
  the exact accepted-factor copy; relabel; same-origin return path); integration Enterprise case asserts
  the message names only "an authenticator app or a verified phone".
- **Limitations:** passkeys are still not accepted for review purposes; that is an owner decision.
  `docs/security/review-step-up-action-matrix.md` not edited.
- **Status: FIXED.**

### P-4: turning on a step-up flag gave no warning about members without a factor

- **Class:** misleading presentation.
- **Root cause:** primary reauth never satisfies a review purpose. Turning on a flag can block members
  who hold no accepted factor, and the panel did not say so.
- **Implementation:** GET returns `stepUpReadiness` per flag (members with the action's permission,
  and how many hold no accepted factor). The panel shows the consequence when a flag is turned on. Save
  is not blocked. The panel also separates "Unsaved changes" from "Saved. Showing the stored values."
  and re-reads after a save.
- **Acceptance test:** integration `stepUpReadiness` counts; render readiness text and saved/unsaved
  states.
- **Limitations:** counts use role permissions only (not legacy grants or delegated scopes) and are
  capped at 2000 members.
- **Status: FIXED.**

### P-5: a stale save spent the step-up proof

- **Class:** defect.
- **Root cause:** the route consumed the challenge before the version compare-and-set, so a stale save
  burned the proof and the user had to verify again after Reload.
- **Implementation:** order is now permission → `expectedVersion` required → version pre-check (409
  `POLICY_VERSION_CONFLICT`, proof not spent) → step-up → compare-and-set write (still authoritative).
- **Acceptance test:** integration "stale version 409 without consuming the proof, then the same proof
  saves".
- **Limitations:** the Enterprise governance PUT still checks the version inside the write, after the
  proof is spent (its factor flow is unchanged).
- **Status: FIXED** (Review settings route).

### P-6: `expectedVersion` was optional

- **Class:** defect.
- **Root cause:** when absent, the server substituted the current version, so a client that omitted it
  got blind last-writer-wins.
- **Implementation:** missing `expectedVersion` → 400 `POLICY_EXPECTED_VERSION_REQUIRED` (proof
  unspent). Both callers send it: the Review settings panel and the Enterprise Governance page
  (`apps/web/app/(app)/governance/policy/page.tsx`). Mobile and extension have no caller.
- **Acceptance test:** integration "missing expectedVersion 400, proof unspent"; workspace-binding suite
  updated to send it.
- **Status: FIXED.**

### P-7 (review M-1): primary reauth was scoped by purpose only

- **Class:** defect (review finding, Medium).
- **Root cause:** eligibility checked only `isPrimaryReauthPurpose(purpose)`. The Enterprise governance
  PUT (`governance.routes.ts`) uses the same purpose with resource `workspace_governance_policy`, so a
  reauth could also save the whole governance policy.
- **Implementation:** `PRIMARY_REAUTH_SCOPES = { GOVERNANCE_POLICY_UPDATE: ["workspace_reviewer_ops_policy"] }`.
  The pair is checked at start (input), at check (the row's resource) and at spend (input and row, and
  they must match). Any other pair takes the pre-change path. The governance page keeps the factor /
  enrolment flow; no web change.
- **Acceptance test:** 4 cases in `team-policy-primary-reauth.integration.test.ts`: governance start
  gives enrolment-required and mints no reauth row; a pre-made PENDING governance row is denied; a
  forged APPROVED governance row is refused by the PUT and stays unspent; a genuine Review-settings
  approval is refused by the governance PUT and still saves Review settings.
- **Limitations:** the new cases were not run against the old code.
- **Status: FIXED.**

### P-8 (review L-5): the password-attempt cap was checked only at start

- **Class:** defect (review finding, Low).
- **Root cause:** `startPrimaryReauthChallenge` counted denials; `answerPrimaryReauthChallenge` did not.
  Many challenges opened at count 0 allowed about one guess per challenge, bounded only by the 5-per-
  minute limiter.
- **Implementation:** `primaryReauthDenialCapReached` (5 denials per 15 minutes) runs at start and at
  answer, before the challenge is spent and before the password is checked: 429, challenge stays
  PENDING. The same pattern was added for TOTP-bound challenges.
- **Acceptance test:** integration L-5 case (7 PENDING, 5 wrong passwords, the 6th with the correct
  password gets 429 and stays PENDING; after the window it approves) and the TOTP equivalent.
- **Limitations:** SMS/WhatsApp unchanged (provider-side limits). Not run against the old code.
- **Status: FIXED.**

---

## B. Coding templates

### C-1: custom templates could not be created or published (410)

- **Class:** product-rule conflict.
- **Root cause:**
  - `POST /v1/coding/schemas/:id/publish` was retired as a typed 410 in `e915a8791` (2026-09-17) after
    the 2026-09-16 scope decision: workspace-level authoring was out of scope, no surface ever
    published a custom draft, and create was classed "missing product UI".
  - `POST /v1/coding/schemas` was retired the same way in `d1592449e` (2026-11-27, F-27).
  - It was a scope decision, not a security finding. The retired path had latent defects: no draft-edit
    route, publish audit with a null actor, no lock or transaction, no plan gate on publish, nothing
    stopping two PUBLISHED rows of one template.
- **What now:** authoring is live again behind the same gates (Team plan and `review.schema.author`,
  i.e. workspace OWNER or platform admin):
  - `POST /v1/coding/schemas` creates DRAFT v1 or a DRAFT v+1 copied from a published or archived
    version (409 `CODING_SCHEMA_DRAFT_EXISTS` when a draft exists);
  - new `PATCH /v1/coding/schemas/:id` edits a DRAFT only, with `expectedUpdatedAt` (409
    `CODING_SCHEMA_DRAFT_CONFLICT`, current revision returned);
  - publish validates fully (400 `CODING_SCHEMA_INVALID` with field paths) and archives the previous
    published version in the same transaction; reviews bound to the old version keep it;
  - archive of an archived row is 409 and reports how many open reviews still use the version;
  - one shared validator `packages/shared/src/coding-schema-draft.ts` for API and web;
  - every write runs under `pg_advisory_xact_lock` per (workspace, template) inside one transaction;
  - web editor `apps/web/app/(app)/review/schemas/_template-editor.tsx`; route dispositions moved to
    PRODUCT_CONNECTED; presentation contract regenerated (routeEpoch 8 → 9).
- **Acceptance test:** `services/api/test/coding-schema-lifecycle.integration.test.ts` 23/23 (18 first,
  5 added for L-1/L-2); with runtime-proof and team-closure: 3 files, 67/67. Render
  `coding-schema-authoring.render.test.tsx` 23/23. Before-fix failure shown: 18 of 18 failed on the old
  service; authoring calls answered 410 (log `coding-before-lifecycle.log`).
  Updated to intended behaviour: `retired-routes-2026-09-16` (30 → 29 tombstones),
  `runtime-proof-cases-review-b`, `phase-rw-audit-emission`, `reviewer-qc-assign-bind-schema-audit`,
  two seed source pins.
- **Limitations:** no browser run of the editor; the review-layout browser gate does not open it.
  The 2026-11-27 implementation register still says authoring stays removed (superseded here).
- **Status: FIXED.**

### C-2: installing default templates was not atomic or concurrency-safe

- **Class:** defect.
- **Root cause:** `seedDefaultSchemas` in `coding-schema.service.ts` ran find → create → publish as
  separate calls with no transaction, lock or unique constraint. Concurrent installs inserted duplicate
  same-version PUBLISHED rows. A crash between create and publish left a DRAFT that later installs
  skipped.
- **Implementation:** per default, one transaction under the template lock: published → no-op; an
  interrupted install draft → publish it (or report `incomplete`); nothing → create and publish v1;
  only archived → v+1 when asked. A request that waited behind another reports `existing`, and the
  web says nothing more was installed. Audit rows carry the actor.
- **Acceptance test:** lifecycle integration file. Before-fix failure shown: 5 concurrent installs on an
  empty workspace created 9 published defaults (expected 6); 5 concurrent "Install again" each claimed a
  restore; 4 concurrent bulk restores restored 24 (expected 6); the stranded draft was skipped.
- **Limitations:** no unique index (optional owner-run migration). Production was not checked for
  duplicates that the old race may already have created.
- **Status: FIXED.**

### C-3 (review L-1): an author's draft could be published as an "unfinished install"

- **Class:** defect (review finding, Low).
- **Root cause:** after the published v1 of a default was archived, the author's "New version" draft
  looked like an interrupted install. The row offered "Complete install" with false copy, and Install
  could publish the author's work in progress.
- **Implementation:** `isInterruptedDefaultInstall`: default slug, version 1, the only row of the slug,
  and a definition equal to the catalog. Anything else is an author draft: install leaves it (outcome
  `author_draft`, counter `authorDrafts`). List rows carry `interruptedInstall`; the web shows
  "Complete install" only when it is true. Publish now requires `expectedUpdatedAt` (400
  `CODING_SCHEMA_REVISION_REQUIRED`).
- **Acceptance test:** lifecycle integration (revision required; author draft never installed, list
  flag false, author publishes it; edited install draft left, untouched one completed); authoring render
  +2 cases.
- **Status: FIXED.**

### C-4 (review L-2): a bind could pin a version that a concurrent publish had just archived

- **Class:** defect (review finding, Low; small window).
- **Root cause:** `bindSchemaToWorkflow` read the schema as PUBLISHED outside the rebind transaction,
  without a lock.
- **Implementation:** inside `rebind`, after the workflow row lock, `SELECT status … FOR SHARE`; not
  PUBLISHED → refused as `SCHEMA_NOT_FOUND`. Lock order is workflow row → schema row; publish and
  archive take no workflow lock.
- **Acceptance test:** lifecycle integration: deterministic case (bind waits behind an uncommitted
  archive, then 409, workflow unbound) and a 12-round race. Lock-order pin in
  `reviewer-qc-assign-bind-schema-audit.test.ts`.
- **Limitations:** not run against the old code.
- **Status: FIXED.**

---

## C. Coding save experience (review page)

### S-1: no panel-level save state; "Saved" showed while re-typing; no Save now

- **Class:** misleading presentation + defect.
- **Root cause:** `apps/web/components/reviewer-workspace/CodingPanel.tsx` showed status per field
  only. After a save, a field being edited kept green "Saved" until blur (D-1). The panel had no
  "saves automatically" line, no aggregate state and no way to save on demand.
- **Implementation:**
  - fixed line "Changes save automatically. Text and numbers save when you leave the field.";
  - panel state (failed > unsaved > saving > saved > idle); "All changes saved" needs a server-confirmed
    save and nothing editing, queued, in flight, failed or in conflict;
  - a field being edited shows "Unsaved — saves when you leave the field";
  - "Save now" (and Ctrl/Cmd+S) re-sends failures and then calls `flushAll()`, the same function and
    queue the decision boundary uses (same lanes, `expectedRevision`, conflict handling); disabled when
    there is nothing to save and during a decision;
  - inline validation with `aria-invalid` / `aria-describedby`; invalid entries are never sent;
  - a conflict shows the other person's stored value with Reload / Keep mine.
- **Acceptance test:** `apps/web/__tests__/render/coding-panel-save-state.render.test.tsx` 25/25;
  related coding/review render files 11 files, 194/194. Before-fix failure shown for D-1 ("expected
  'Saved' not to be 'Saved'"; log `coding-panel-before-misreports.log`).
- **Status: FIXED.**

### S-2 (D-2): a failed refresh removed the panel and let a decision skip unsaved coding

- **Class:** defect.
- **Root cause:** `ReviewCodingSection.tsx` re-reads after every write. A failed re-read set the load
  state to failed and unmounted the panel; its flusher unregistered, so the next decision's flush found
  no panel and reported success while a draft was unsaved.
- **Implementation:** a failed refresh of a shown panel keeps it mounted and shows "Could not refresh
  Coding. Your entries are kept." with Retry. The first-load failure is unchanged.
- **Acceptance test:** save-state render file (2 D-2 cases). Before-fix failure shown: panel gone, and
  the flush returned `{ ok: true }` instead of naming the unsaved field.
- **Status: FIXED.**

### S-3 (D-3): a schema change elsewhere discarded unsaved entries

- **Class:** defect.
- **Root cause:** a re-read with a different binding changed the panel key, so it remounted and dropped
  drafts silently.
- **Implementation:** with unsaved work, the switch is held: the old panel stays, an alert names the new
  schema and offers "Show the new schema". With nothing unsaved the new schema shows at once with a
  note. Writes to the old schema's fields are refused by the server and shown as "Could not save".
- **Acceptance test:** save-state render file (2 D-3 cases). Before-fix failure shown: no notice and the
  draft was discarded.
- **Status: FIXED.**

### S-4: only the decision that finished a round kept a coding snapshot

- **Class:** defect.
- **Root cause:** `review-decision.service.ts` stored `codingSnapshot` on the `DECISION_LOGGED` event
  only for the finalizing decision. Coding values are shared per review, so a second reviewer could
  overwrite the first reviewer's coding with no record of it.
- **Implementation:** every recorded decision (first, second, adjudication) stores a snapshot in the
  same transaction under the workflow row lock; `codingSnapshotFinal` keeps the old meaning. No
  migration (JSON on the existing event). GET `/v1/reviewer-ops/workspace/:id/decisions` returns
  `codingSnapshot` per decision; `DecisionLineagePanel.tsx` shows "Coding when this decision was
  recorded" (collapsed, read-only). Section copy now says each recorded decision keeps a copy.
- **Acceptance test:** `services/api/test/coding-decision-snapshot.integration.test.ts` 4/4; regression 5
  files 48/48. Before-fix failure shown: 3 cases failed with the service change reversed (log
  `coding-panel-before-api-snapshot.log`).
- **Limitations:** decisions recorded before this change have no snapshot (or only the final one);
  nothing historical is rewritten. REQUEST_INFO is not a decision and has none.
- **Status: FIXED.**

### S-5: snapshot choice values showed stored values, not option labels

- **Class:** misleading presentation.
- **Root cause:** the snapshot stores values only.
- **Implementation:** the decisions read adds the field's current options for single/multi-select
  values (one team-scoped read); the stored snapshot is unchanged. The panel shows the label and falls
  back to the stored value when the option no longer exists.
- **Acceptance test:** new `decision-coding-snapshot-labels.render.test.tsx` (2 cases), in an 11-file
  render batch.
- **Status: FIXED.**

### S-6: the coding card offered Retry for a plan or permission refusal

- **Class:** misleading presentation.
- **Root cause:** `ReviewCodingSection.tsx` treated a 403 on the coding read as a load failure: "The
  coding for this review could not be loaded." plus Retry, which would only be refused again. The schema
  card (`CodingSchemaBindingPanel.tsx`) said "a workspace owner or admin can set one up", but ADMIN
  cannot author.
- **Implementation:** a 403 sets a `refused` state with "Coding is not available to you in this
  workspace." and no Retry. The binding panel says "a workspace owner", states the plan for a plan
  refusal, and marks a review bound to an archived version ("Archived version").
- **Acceptance test:** `review-coding-section-remediation.render.test.tsx` (new refusal case);
  `coding-schema-archive-bind.render` and `team-closure-settings-monitoring.render` assert no "admin".
  With the refusal case added, the five coding render files (`review-coding-section-remediation`,
  `coding-ir-refresh-and-flush`, `coding-panel-save-state`, `coding-schema-archive-bind`,
  `coding-autosave-ordering`) give 90/90. The refusal case was written with the fix and was not run
  against the old code.
- **Status: FIXED.**

---

## D. Reviewer Copilot for Team

### AI-1: a Team owner could not turn on the Reviewer Copilot

- **Class:** defect + misleading presentation.
- **Root cause:**
  - The backend already stored, plan-checked and enforced `reviewerCopilotEnabled` per workspace.
  - Settings → AI for non-Organization workspaces rendered only `LAUNCHED_PERSONAL_AI_FEATURES`
    (`apps/web/lib/ai/aiAssistanceView.ts`), which leaves the copilot out.
  - `ai-assistance-status` gave one boolean, so the review card could not say why it was off, and it
    could say "available" on a deployment without an AI provider.
- **Implementation:**
  - "Review assistance" card with the switch in the personal-assistance view when the workspace is not
    an Organization and the envelope has `REVIEWER_OPS_VIEW`; disabled while AI is off, saving or not in
    the plan. Members see the state, no switch.
  - Additive `copilotStates: {reviewer, case}` on GET `/v1/workspaces/ai-assistance-status`: plan first
    (NOT_INCLUDED_IN_PLAN), then AI_OFF, DISABLED_FOR_WORKSPACE, NOT_PERMITTED_FOR_ROLE,
    PROVIDER_UNAVAILABLE (same check as the disclosure), ENABLED. `copilots.reviewer` is true only when
    ENABLED.
  - `ReviewerCopilotPanel.tsx` copy per state; the Settings link only for a viewer with
    SETTINGS_MANAGE; the provider state says "not available right now".
  - The existing PUT, plan refusal, audit and conflict paths are reused.
- **Acceptance test:** `services/api/test/team-reviewer-copilot-switch.integration.test.ts` 7/7 (default
  off; MEMBER/VIEWER refused with no row; FREE refused with NOT_INCLUDED_IN_PLAN; OWNER and ADMIN switch
  with audit; no provider → PROVIDER_UNAVAILABLE; cross-tenant 404; a run after switch-off is
  `policy_denied` with no provider call and no plan operation; review, evidence and criteria unchanged).
  Regression 31/31; API unit 20/20. Render `copilot-availability.render.test.tsx` 11/11 and new
  `team-ai-reviewer-copilot-switch.render.test.tsx` 7/7. Before-fix failure shown: with the old panel and
  hook, 8 of 11 render cases failed.
- **Limitations:** an exhausted monthly allowance is not a copilot state. A denied run still passes the
  rate-limit guard and records a `policy_denied` run (pinned, spends nothing). No browser run.
- **Status: FIXED.**

---

## E. Escalations

### E-1: escalation actions mixed state with permission, and the projection drifted from the routes

- **Class:** defect + misleading presentation.
- **Root cause:**
  - `GET /v1/reviewer-ops/escalations` (`reviewer-ops.routes.ts`) checked "not active" first, so a
    closed row hid whether the viewer could have acted.
  - `viewOnlyEscalation` in `apps/web/app/(app)/reviewer-ops/escalations/_section.tsx` treated
    `escalation_not_active` like `reviewer_required`: an owner on a resolved row read "Your workspace
    role can view escalations but not act on them".
  - Drifts: suppress was projected with `owner_or_admin_required` while the route requires OWNER/ADMIN
    and `review.escalate` (`review_bulk_required`); a REASSIGNED row was marked `already_acknowledged`
    although the state machine allows acknowledging it; route guards put `reason` only at the top level,
    which the web did not read; `REVIEW_NOTE_REQUIRED` from the engine was 409, elsewhere 400.
- **Implementation:**
  - one shared projection `projectEscalationMoves()` in `packages/shared/src/reviewer-ops.ts`, in route
    order, with a class per refusal (state, permission, independence …) and `permissionReason` on closed
    rows; row-level `viewerCanAct`;
  - suppress uses the route's own bulk authority; acknowledge is refused as state only for ACKNOWLEDGED;
  - guards also send `error.details.reason`; engine note-required is 400;
  - `viewOnlyEscalation` deleted; "View only" appears only on an active row the viewer cannot act on;
  - reassign picker: `assignable-reviewers?escalationId=` marks each person eligible or not with the
    reassign's own rule.
- **Acceptance test:** `services/api/test/escalation-actions-and-incident-sync.integration.test.ts` 13/13;
  related integration 11 files, 189/189; shared `escalation-move-verdicts.test.mjs` (5 cases, shared
  suite 1587/1587). Before-fix failure shown: API 11 failed, 1 succeeded (log
  `escalations-before-api.log`).
- **Limitations:** the engine still accepts ACKNOWLEDGED → ACKNOWLEDGED; only the projection and UI
  stop offering it.
- **Status: FIXED.**

### E-2: escalation rows were tall, hid outcomes and showed refusals behind dialogs

- **Class:** misleading presentation.
- **Root cause:** up to six buttons per row; details never showed who acknowledged, resolved or
  suppressed, when, or why; refusals were shown behind the modal; "View the related incident" opened the
  Operations root; the deep-linked row was not focused; a transport failure of the linked read was
  reported as "not visible to you".
- **Implementation:** compact row with one `AppRowMenu` (items may carry a description); Details with
  summary, origin and exact time, assignee, outcome with actor and note, history, independence, linked
  incident with its own status and `/operations?incident=<id>`, restrictions grouped by class.
  Resolve/Suppress dialog says it does not decide the review, the incident closes with it, and (for a
  forcing escalation) that the independence requirement no longer comes from it; refusals stay inside
  the dialog with the text kept. Success notice names the escalation and takes focus. Deep link:
  by-id read, row shown first, focused, details open; a failed read offers Retry. Stacked card at
  900px or less.
- **Acceptance test:** new `escalations-actions-menu.render.test.tsx` 14/14; with the updated
  `escalations-step-up-and-reauth`, `review-remediation-2026-11-27` and `team-review-monitoring`: 38/38.
  Wider render: operations 252/252; review/escalation/reassign/inspector 37 files, 403/403. Before-fix
  failure shown: 13 failed, 1 succeeded; an owner on a resolved row saw the role sentence (log
  `escalations-before-web.log`).
- **Limitations:** the 390px layout is checked structurally only (jsdom has no cascade); no screenshot.
  The suppress actor comes from the audit row (no column); older rows show times without an actor.
- **Status: FIXED.**

### E-3: escalation and operational incident disagreed

- **Class:** defect + misleading presentation.
- **Root cause:**
  - Escalation → incident closed only through the API reconciler probe, up to about 15 minutes later.
  - Incident suppress was allowed while the escalation was active (Operations "Suppressed", Monitoring
    "Open").
  - Remediation guidance (`remediation-registry.ts`) said the incident "closes when the escalated
    review is completed"; the source registry and lifecycle rationale named the workflow status as the
    authority; runbooks claimed Acknowledge silences indicators, a multi-select exists, filters survive
    the redirect, and "all actions are reversible".
- **Implementation:**
  - immediate close: at the end of `resolveEscalation` / `suppressEscalation`, if no escalation for
    (workflow, reason) is still active, the incident is closed as a source recovery, with text saying it
    does not mean a technical cause was repaired and does not decide the review;
  - deferred close: inside a caller transaction nothing runs on the transaction client; a committed-state
    re-check runs afterwards on the top-level client (lock order unchanged; a rollback leaves the
    incident open); the reconciler probe is unchanged as the backstop;
  - `transitionIncident` refuses RESOLVED and SUPPRESSED while the escalation is active
    (`CONDITION_STILL_ACTIVE`, `details.reason = review_escalation_active`); Operations shows its own
    notice;
  - the incident drawer lists the escalation(s) with their own status and a Monitoring deep link
    (visibility-scoped);
  - copy fixed in the remediation and source registries, lifecycle rationale, both runbooks
    (`docs/runbooks/reviewer-escalation-backlog.md`, `reviewer-sla-breach.md`) and the regenerated
    runbook catalog.
  - Resolving an incident never touches the escalation, the review, evidence or independence (tested).
- **Acceptance test:** escalation integration file (incident closed after resolve and after suppress;
  suppress refused while active; incident resolve does not touch the escalation). Before-fix failure
  shown: incident still OPEN after resolve; incident suppress accepted.
- **Limitations:** the incident fingerprint stays per (reason, workflow), so several escalations can
  share one incident (the drawer lists up to 5). New Operations strings are English only.
- **Status: FIXED.**

---

## F. Inbox and Monitoring figures

### D-16: Overdue / Due soon membership and counts read a stale stored status

- **Class:** defect (was UNVERIFIED; reproduced).
- **Root cause:** the Overdue/Due soon views, the Deadlines cards and queue intelligence read the stored
  `sla_status`, which only the sweep updates (every 5 minutes at best). Row badges compute at read time.
  Between sweeps, time passing alone made them disagree (forward drift); assigning a breached review left
  it in Overdue with a healthy badge (reverse drift). Rows without a stamped window used 6 hours instead
  of the workspace policy.
- **Implementation:**
  - new `services/api/src/services/reviewer-ops/review-sla-membership.ts`: SQL superset on deadline
    columns, then the sweep's own function with read-time facts and the policy window;
    `countSlaViews` (cap 5000, returns `capped`);
  - used by the Inbox views, Deadlines cards, queue intelligence, live workload, reviewer performance,
    Command Center tiles and reviewer analytics; row projections use the workspace window;
  - the stored status stays the sweep's latch: breach events and e-mail still fire once;
  - five more surfaces moved to read-time membership: Command Center per-reviewer chips
    (`countSlaViewsByAssignee`), workspace admin Overdue tile, collaboration task targets, governance
    snapshot warnings, and the legacy `GET /v1/review-operations/queue?slaStatus=` filter;
  - L-3 (review): Overdue/Due soon paging is keyset on the queue order, no `cursor` + `skip: 1`;
  - L-4 (review): `capped` reaches every count caller; the web shows "N+" on Command Center tiles and
    chips, workspace admin, Operations analytics and the Deadlines cards.
- **Acceptance test:** `services/api/test/team-review-d16-sla-read-time-membership.integration.test.ts`
  8/8 (forward drift with latch preserved, reverse drift, pause, policy window, paging, workload and
  performance, L-3 cursor row leaving the view, the five surfaces). Before-fix failure shown: 5 of 5
  original cases failed (log `d16-before.log`). Related counters and coding: 6 files, 66/66.
- **Limitations:** L-3 and the surfaces test were not run on the old code (except one observation of an
  intermediate variant returning an empty page 2). The queue order includes `updatedAt`, so a write
  between pages can still repeat or skip that row. Persisted workload snapshots cannot carry `capped`.
  `capped = true` itself is not exercised (needs more than 5000 candidates); no render test for "N+" on
  Command Center, workspace admin or analytics.
- **Status: FIXED.**

### D-15: web bulk flag vs server bulk gate

- **Class:** unverified suspicion.
- **Root cause (of the suspicion):** the Inbox enables bulk from `reviewQueuesIncluded ∧ BULK_ACTIONS`;
  the server uses the commercial ladder, reviewer capability and OWNER/ADMIN with `review.escalate`.
  Both come from `resolveEffectiveReviewCapabilities`; the web side can only be stricter.
- **Implementation:** no code change.
- **Acceptance test:** `services/api/test/team-review-d15-bulk-gate-parity.test.ts` 52/52 (whole plan
  catalog × 5 contract variants × kinds × roles); `team-review-d15-x3-gates.integration.test.ts` (TEAM
  owner admitted; TEAM member and PRO owner refused, rows unchanged), 5/5 with X-3.
- **Status: UNREACHABLE+INVARIANT.**

### X-3: external review on legacy evidence with no workspace

- **Class:** unverified suspicion.
- **Root cause (of the suspicion):** the record panel gets `teamId = null` for legacy teamless evidence.
  Grants cannot have a null workspace (NOT NULL); evidence created today always has one. The issuer
  refuses a teamless record with `invalid_scope`; the panel shows its honest no-workspace copy.
- **Implementation:** no code change.
- **Acceptance test:** same integration file: schema NOT NULL check; teamless record refused (400,
  0 grants) after a real TOTP step-up, while the same owner issues on a workspace record (201).
  Render `team-review-x3-teamless-external-review.render.test.tsx` 2/2 (no issue form, no request).
- **Limitations:** owners of legacy teamless records cannot invite an outside reviewer from them.
- **Status: UNREACHABLE+INVARIANT** (unreachable for new data; legacy refusal pinned).

### K: Monitoring figures and states

- **Class:** defect + misleading presentation.
- **Root cause and implementation:**
  1. range switch kept the previous range's figures under the new label
     (`apps/web/app/(app)/reviewer-ops/sla/_sections.tsx`): now reset to Loading;
  2. the previous workspace's dashboard stayed visible while the next loaded: now cleared;
  3. capacity was banded low/limited/available by web-only thresholds: now "N / 100" with the formula;
  4. escalation trend bars used risk red for "opened": now the cards' category tokens with a legend;
  5. reviewer performance counted Overdue from the stored latch (including completed reviews) and
     treated reviews without a deadline as on time (`reviewer-ops/analytics.service.ts`): now open
     reviews overdue at read time, and "On time" = completed-in-range reviews that had a deadline and met
     it; none → "No completed reviews with a deadline in range";
  6. live workload uses the read-time reading (D-16); 7. capped counts show "N+".
  Metrics, Quality, Deadlines badges, Workload alerts and escalation analytics were checked and found
  correct.
- **Acceptance test:** new `team-review-monitoring-consistency.render.test.tsx` 13/13 (500 and lost
  answer on Deadlines, Workload, Metrics, Escalation analytics, Quality; range switch; card identities;
  trend colours; capacity; capped); `team-review-monitoring.render.test.tsx` 8/8 (3 copy strings).
  `team-review-eligibility-plan-gates` fixture given a met deadline for the new On time rule; re-run
  10/10.
- **Limitations:** the render tests were written after the fixes and not run on the old code. The
  Metrics service does not apply restricted-case reach (team-wide figures).
- **Status: FIXED.**

---

## G. CI

### CI-1: the updated-report journey counted tests from free log text

- **Class:** defect.
- **Root cause:** `.github/workflows/updated-report-journey.yml` took the count from a log that also
  carried the JSON reporter's metadata (commit message, PR diff), so misleading text could set the count.
- **Implementation:** PR #17 brought in (`PLAYWRIGHT_JSON_OUTPUT_NAME`; `scripts/ci/playwright-json-result.mjs`
  reads only `report.stats`), plus:
  - G1: a non-empty or non-array top-level `errors` is a refusal;
  - G2: every refusal prints the count line and exactly one `::error` annotation on stdout (escaped);
    the workflow always emits an annotation, with a fallback when no failure lines exist;
  - G3: the old report is removed before the run.
  The gate stays `status != 0 || counted != 0`. The minimum stays 55, now described as a floor.
- **Acceptance test:** `services/api/test/ci-playwright-json-result.test.ts` 14/14; with deploy-images
  gate and rpc-timeout excusal tests: 3 files, 42/42. Manual mutation check: disabling the unexpected,
  errors or minimum check was caught each time.
- **Limitations:** the real Playwright `errors[]` shape on a globalSetup failure and the annotation
  rendering are not verified on a runner. actionlint was not run.
- **Status: FIXED.**

### CI-2: the Memurai install guard trusted Chocolatey's exit code

- **Class:** defect.
- **Root cause:** `uc1-browser-acceptance.yml` checked only `$LASTEXITCODE`. On a feed 504 Chocolatey
  installs "0/0" packages and exits 0, so the step succeeded and the acceptance step failed later on the
  API readiness wait. The check would also have failed valid exit codes 1641 and 3010.
- **Implementation:** the Memurai block runs first in the step. Up to 3 attempts; success needs the
  `Memurai*` service and a success code (0, 1641, 3010). Named infrastructure errors for not installed,
  install failed, did not start, and not answering. Readiness = raw TCP `PING` → `+PONG` on 127.0.0.1:6379
  within 30 s (`scripts/ci/redis-ping.ps1`).
- **Acceptance test:** `scripts/ci/redis-ping.test.ps1` 8/8 cases against local Redis; the guard block
  simulated with mocks in Windows PowerShell 5.1 across 7 scenarios (feed 504, retry then ready, 3010,
  service present, failed code, start throws, no answer), each with the expected outcome.
  `apps/extension/test/uc1-results.test.mjs` 13/13.
- **Limitations:** not run on a Windows runner; the real service name and pwsh 7 are unverified. No
  workflow-text contract test.
- **Status: FIXED.**

### CI-3: playwright-e2e discovery count failed open

- **Class:** defect.
- **Root cause:** `.github/workflows/playwright-e2e.yml` (e2e shard step and layout step) grepped
  "Total: N tests" without anchoring. Two captured numbers made `[ … -lt 55 ]` error with status 2;
  `if` read that as false and the step passed.
- **Implementation:** `sed -nE 's/^Total: ([0-9]+) tests? in .*/\1/p' | tail -1 || echo 0`, then any
  value that is not one plain number becomes 0 and fails the check.
- **Acceptance test:** the fail-open was reproduced in a Git Bash simulation under `set -euo pipefail`.
  6 simulated `--list` outputs (title noise both ways, singular "1 test", no summary, `--list` exit 1,
  plain total) each gave the expected outcome.
- **Status: FIXED.**

---

## H. Browser journeys (final build)

Real Chromium against the isolated stack (API :8291, worker :8292, web :3292) built from this working
tree. The runner refuses unless the API reports `isolated: true`, no env files loaded and no live
credential names. Synthetic users and records only; e-mail is recorded to a file.

| Spec | Result |
|---|---|
| `e2e/team-review-experience-2026-12-01.spec.ts` (new): J1 policy save with password reauth, cancel, wrong password, read-only roles; J2 custom template create → duplicate-identifier error → publish → bind → fill (Arabic, multiline, emoji, out-of-bounds number) → Save now → reload readback → decision → snapshot with option labels → new version leaves the binding; J3 default recovery (all archived, mixed, admin disabled with reason); J4 Copilot switch on/off, card states, member/viewer cannot toggle, direct run denied; J5 escalations (resolved row without permission accusation, viewer view-only, menu keyboard, dialog keeps text on refusal, incident closes on resolve, deep link beyond the first 100); J5b menu focus ring; J6 overdue before the sweep | 7/7 |
| `e2e/team-review-experience-layout-2026-12-01.spec.ts` (new): 11 surfaces at 1440×900, 768×1024, 390×844 and real 200 % browser zoom, with geometry checks (no horizontal overflow; save state and first menu item below the sticky header) | succeeds; 60 images |
| `e2e/team-closure-2026-11-29.spec.ts` | 8/8 after updating C1, C2, C7, C8 to the intended behaviour (reauth instead of enrolment; actions in the menu; Copilot link to Settings → AI, with a check that the switch exists; install wording) |
| `e2e/team-experience-2026-11-29.spec.ts` | 3/3 (J2 now checks the viewer's menu instead of a removed attribute) |
| `e2e/review-remediation-a11y.spec.ts` | 6/6 |
| `e2e/review-remediation-journeys.spec.ts` | 13/13 |

Each journey reads its result back from the API or the database (policy version and values, the
step-up challenge status, coding values, the decision snapshot, archived template rows unchanged, the
AI policy flag, escalation and incident statuses, the stored SLA status untouched by reads).

**200 % zoom is real browser zoom:** installed Chrome with a throwaway profile whose saved default zoom
is 200 %, a 1440×900 window and no device scale factor. Measured in the same window:
devicePixelRatio 1 → 2 and innerWidth 1404 → 702, with the preference read back from disk.

**Layout problems found in the first captures and fixed (L-UX):** read-only multiline/Arabic values
collapsed to one line; "Required" shown under a field holding an unsaved draft; the policy Save
button read "Saving…" behind the confirmation dialog; "Confirm + retry" button label; escalation
details right-aligned across the page and links styled as text; at 200 % the Actions menu opened
under the sticky header; at 200 % the sticky header hid scrolled-to targets (global
`scroll-padding-top`); sub-tabs clipped at 390 px (they wrap now); the disabled-install reason only
in a tooltip (visible text with `aria-describedby`); raw ids and "NORMAL" on the Workload preview;
a faint menu focus ring (2 px accent outline); remove buttons without button affordance. After the
fixes the layout spec and the journeys were run again on a rebuilt web: both succeed.

## I. CI and release

Recorded in the review package after the push (CI runs, images, digests, release statuses and the
read-only production check). This file is committed before the push and cannot carry them.
