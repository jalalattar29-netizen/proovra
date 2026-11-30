# Team Review closure register (2026-11-29)

This register continues from deployed PR #14 (`b1e67b6ab`). It is not a restarted audit. It carries
forward:
- every row of the PR #14 disposition register;
- every concern in the independent review of that package (IR, IR-E1…IR-E6);
- the owner's observations UX-01…UX-13 with their six production screenshots.

Overlapping causes are merged, and every source id is kept in the "Provenance" column.

**Classification:** defect · setup prerequisite · product-rule conflict · misleading presentation ·
unverified suspicion.

**Status:**
- **FIXED:** implemented on `team/closure-2026-11-29` (section J: on `team/closure-unassigned-guidance`), with the test named.
- **NOT A REGRESSION:** diagnosed with evidence; the cause lies outside the product code.
- **RULE:** resolved by a stated product rule, implemented and tested.
- **OPEN-DECISION:** needs the owner's decision or approval; the consequence is stated.
- **FOLLOW-UP:** real, outside the Review surfaces; the consequence is stated.
- **UNVERIFIED:** suspicion only; why it stays unverified is stated.

**Test locations:**
- **IT:** `services/api/test/team-closure-2026-11-29.integration.test.ts`, live PostgreSQL. Before
  the fix, against the base server code: 12 failed and 7 passed. After: 19 passed.
- **RT-states:** `apps/web/__tests__/render/review-closure-states.render.test.tsx`.
- **RT-baseline:** `review-collision-baseline.render.test.tsx`. Before the fix: 5 failed. After: 5 passed.
- **RT-settings:** `team-closure-settings-monitoring.render.test.tsx`.
- **RT-inbox:** the "Closure" block in `review-remediation-inbox.render.test.tsx`.
- **RT-esc:** `review-remediation-2026-11-27.render.test.tsx` (E-2 block), with
  `team-review-monitoring.render.test.tsx`.
- **RT-location:** `review-location-offer.render.test.tsx` (CTX-3).
- **E2E:** `e2e/team-closure-2026-11-29.spec.ts` (C1–C6), on the isolated real API and database stack; J12
  in `e2e/review-remediation-journeys.spec.ts` for the external portal (IR-E6).

---

## A. Review page: state, lifecycle and concurrency

### UX-05: false collision warning after the viewer's own action

- **Provenance:** UX-05 (owner screenshot "Review archived" + "Another operator updated…").
- **Class:** defect.
- **Root cause:** `page.tsx` captured the signature once, with `prev ?? sig`. `reloadAll` never
  advanced it, and Reload called the same `reloadAll`. There was no guard against late responses.
- **Intended behaviour:**
  - the viewer's own successful action is acknowledged;
  - an explicit Reload acknowledges only after a successful read;
  - another operator's change still warns;
  - a failed read acknowledges nothing;
  - a new review or workspace starts a clean baseline, and late responses are dropped.
- **Implementation:**
  - `load({acknowledge})`, a `loadSeq` sequence guard and `ackFromSeq`. A pending acknowledgement
    is dropped on a failed read.
  - `reloadAll({acknowledge})` on every own success: start, pause, resume, decision, reassign,
    escalate, independence request, archive, reopen, claim, challenge filed.
  - The Reload button uses `reloadAcknowledged`.
  - The baseline is reset per review.
  - Focus mode now also shows the warning.
  - The server's concurrency checks are unchanged.
- **Acceptance test:** RT-baseline covers own archive, repeated own actions (reassign then archive),
  an external change that warns and is then acknowledged, a failed Reload that keeps the warning,
  and a review switch with a late response.
- **Status: FIXED.**

### UX-06: archived or queued reviews show contradictory guidance

- **Provenance:** UX-06 (archived and queued screenshots), D-09, R-2.
- **Class:** misleading presentation + defect.
- **Root cause:**
  - `deriveReviewState` returns `first_required` with no decision rows, whatever the lifecycle.
  - The panel and Next step mixed that state with "already resolved".
  - A queued review had no claim action: the self-claim door existed but was not projected.
- **Intended behaviour:**
  - lifecycle and decision outcome are presented separately;
  - archived without a decision reads "Archived · no decision";
  - a queued review offers Claim (reviewer-capable) or Assign (assigner), or says who can.
- **Implementation:**
  - New viewer action `claim` in `computeViewerActions`, matching the door's conditions:
    reviewer-capable, unassigned, QUEUED, open.
  - `postClaim` posts the existing door.
  - Next step primaries `claim` / `assign_reviewer`, plus `lifecycleNextStepNote`.
  - `DecisionLineagePanel` takes `lifecycle` and `unassigned`.
- **Acceptance test:**
  - IT §4: the MEMBER is offered Claim, claims, then sees `already_assigned_to_you`; the VIEWER
    is not offered Claim.
  - RT-states: archived; queued with Claim (posts the door); queued with nobody permitted.
  - E2E.
- **Status: FIXED.**

### RP-2: a later trigger rewrites a finished round

- **Provenance:** RP-2, IR P1.
- **Class:** defect.
- **Root cause:** `loadCurrentRoundDecisionState` and `classifyCurrentRounds` recomputed the live
  requirement for any round with decisions, including finished ones.
- **Rule:** a round the decision transaction logged as resolved, on a terminal stage
  (APPROVED_INTERNAL / REJECTED_INSUFFICIENT / CLOSED), keeps its outcome. A requirement that
  appears later is reported as `requirementSinceResolution` and governs the next round after a
  reopen. Writes already refuse a terminal stage (`review_already_resolved`).
- **Implementation:**
  - `loggedRoundOutcome` reads the DECISION_LOGGED `nextValue` for the current round.
  - Applied in both the per-row reader and the batched classifier, so queues, counts, Close and
    the projections agree.
  - The decisions GET returns the field and the panel explains it.
- **Acceptance test:** IT §1. A single-reviewer approval, then the workspace policy requires a
  second decision: state stays `resolved`, `requirementSinceResolution` is set, and approve
  stays refused as `review_already_resolved`.
- **Status: FIXED.**
- **Limitation:** legacy rounds without a DECISION_LOGGED event keep the previous derivation.

### RP-10: schema rebinding on a finished review

- **Provenance:** RP-10, IR P1/P2.
- **Class:** defect.
- **Root cause:** `bindSchemaToWorkflow` checked only that the schema was published.
- **Rule:** a finished review's coding schema is part of its record. To change it, reopen the
  review (a new, audited round).
- **Implementation:** the refusal `WORKFLOW_CLOSED` is decided under the workflow row lock, the
  same lock decisions, coding writes and Close take. The UI shows the closed state and refusal text.
- **Acceptance test:** IT §2:
  - bind on an open review succeeds;
  - bind on a finished review is refused (409 `WORKFLOW_CLOSED`, binding unchanged);
  - a bind racing the final decision either lands before it or is refused, never after.

  Also RT-settings ("finished review is closed").
- **Status: FIXED.**

### RP-5: "reassign it" with nobody to reassign to

- **Provenance:** RP-5.
- **Class:** misleading presentation.
- **Root cause:** a fixed sentence, regardless of staffing.
- **Implementation:** with `handoff.staffing = no_eligible_reviewer` or 0 eligible, the sentence
  says nobody else is eligible yet and how to fix it.
- **Acceptance test:** E2E (one-member workspace); `tsc`.
- **Status: FIXED.**

### RP-1: one-member dead ends from explicit rules

- **Provenance:** RP-1.
- **Class:** product-rule conflict.
- **Rule:**
  - explicit independence rules (an escalation that requires it, a legal hold, redaction, or the
    workspace policy) are kept;
  - ordinary reviewing needs only one reviewer;
  - every rule names its cause and the next action, and the handoff banner covers no eligible
    reviewer or adjudicator (PR #14);
  - RP-5 removes the misleading "reassign it".
- **Acceptance test:** the PR #14 handoff render tests; E2E one-member journey.
- **Status: RULE.**

### RP-7: historical review 8e8db933 blocked by its preserved legacy rule

- **Provenance:** RP-7, appendix "Historical review".
- **Class:** product-rule conflict.
- **Rule:** the historical record is not changed silently.
- **Prepared:** an exact-ID, **read-only** plan command for the owner (below). It is not run
  against production from here, and nothing is applied.
- **Status: OPEN-DECISION.** It needs the owner's approval of the listed record ids.
- **Consequence until approved:** that one review still needs an independent second decision.

### RP-16: Copilot offered when the AI-policy read fails

- **Provenance:** RP-16.
- **Class:** defect.
- **Root cause:** `aiEnabled={copilots?.reviewer !== false}` treated an unknown policy as allowed.
- **Implementation:** fails closed. The panel says "checking" while the read is pending and
  "could not be checked" after a failure.
- **Acceptance test:** RT-states.
- **Status: FIXED.**

---

## B. Challenge eligibility

### RP-11 / D-17: challenge offered beyond the server rule; duplicates; focus mode; VIEWER link

- **Provenance:** RP-11, D-17, IR P2.
- **Class:** defect.
- **Root cause:**
  - the projection checked only reviewer capability;
  - the write route also requires the plan (REVIEW_TASKS_AND_QUEUES) and `review.disagree`;
  - `fileDisagreement` had no duplicate rule;
  - the Challenged decisions route registry required only REVIEWER_OPS_VIEW;
  - focus mode omitted the challenge entry.
- **Rule:** a decision has at most ONE open challenge (FILED / UNDER_SECOND_REVIEW /
  UNDER_SUPERVISOR_REVIEW), whoever filed it. A new one may be filed after it is resolved or
  withdrawn.
- **Implementation:**
  - the check and insert run under the workflow row lock, with denial `DISAGREEMENT_ALREADY_OPEN`;
  - the projection applies the plan, `review.disagree` (from the same stored role) and the
    open-challenge exclusion;
  - the registry requires REVIEWER_OPS_ACT (VIEWER refused by the API);
  - focus mode shows the challenge entry and "Leave focus mode" for notes.
- **Acceptance test:**
  - IT §3: sequential duplicate refused and the projection says `challenge_already_open`;
    concurrent filing records exactly one; the VIEWER is refused and not offered.
  - RT-states: focus mode.
- **Status: FIXED.**

---

## C. Coding, notes and setup

### UX-04 (found by the closure journeys): the coding card did not refresh after an archive

- **Class:** defect.
- **Root cause:** the card read its binding once and ignored page actions, so after the viewer
  archived the review it still offered "Choose coding schema".
- **Implementation:** the page passes its `refreshKey`; the card re-reads after every action and
  shows the closed state.
- **Acceptance test:** E2E C1 asserts the closed state after the viewer's own archive;
  RT `coding-schema-archive-bind`.
- **Status: FIXED.**

### UX-04 / D-13 / RP-15 / RP-14: coding setup and limits

- **Provenance:** UX-04, D-13, RP-15, RP-14.
- **Class:** misleading presentation + defect.
- **Root cause:**
  - the empty state opened an unusable Bind form, with a link to a retired route and no way back;
  - `writable` ignored the plan;
  - bulk tagging was offered without schemas;
  - limits were enforced only on the server;
  - raw enum labels were shown.
- **Intended behaviour:**
  - states are distinguished: not included / no permission / none published (setup path for a
    schema author; explanation otherwise) / unbound (inline picker) / loading / failed / closed;
  - coding stays optional.
- **Implementation:**
  - the card loads the published schemas up front;
  - "Set up coding schemas" goes to `/review/settings?section=schemas&returnTo=/reviewer-ops/<id>`,
    and the schemas section shows "back to the review";
  - `writable.reason = not_included` (plan gate);
  - the queue projection gains `codingSchemaBound`, so bulk tag says how many selected reviews it
    cannot change and is disabled when none can be;
  - TEXT max length (counter) and NUMERIC bounds are checked before sending;
  - enum values are shown as words.
- **Acceptance test:** RT-settings (three coding-card states); RT-inbox (D-13); E2E (no schema →
  install → back → bind).
- **Status: FIXED.**
- **Limitation:** custom schema authoring and publishing stay retired on the server (410). Setup
  means installing the six published defaults.

### RP-12: notes composer for non-reviewers; notes capped at 50

- **Provenance:** RP-12, IR.
- **Class:** defect.
- **Root cause:** the composer was always shown, `take 50` had no cursor, and
  `total = items.length`.
- **Implementation:** cursor paging, the true `total`, and `viewerMayAdd` from the POST's rule.
  The panel offers "Load older notes (n of N)" and shows a read-only notice.
- **Acceptance test:** IT §7; RT-states.
- **Status: FIXED.**

### UX-03 / UX-11: criteria form affordances; settings section tabs

- **Provenance:** UX-03, UX-11.
- **Class:** misleading presentation.
- **Root cause:** raw `<input>` elements with placeholders as labels and a disconnected checkbox
  and remove control; the section tabs had no hover affordance.
- **Implementation:**
  - one `CriterionRowsEditor` (fieldset per criterion) on the established `app-*` form classes,
    with persistent labels, examples, required checkbox, labelled remove and inline errors;
  - the same editor in the draft editor;
  - tabs get a pointer, a hover surface and the accent.
- **Acceptance test:** RT-settings (labels, inline errors, create posts every criterion); E2E
  (fresh workspace: create, edit, publish, published immutable).
- **Status: FIXED.**

---

## D. Inbox: paging, bulk actions and saved views

### D-04: load-more failure discarded the cursor

- **Class:** defect.
- **Implementation:** the cursor is kept and the button becomes "Retry loading more".
- **Acceptance test:** RT-inbox.
- **Status: FIXED.**

### D-03: mutations reloaded page one and blanked the list

- **Class:** defect.
- **Implementation:** `refreshLoaded` re-reads as many rows as were loaded, in pages of 100, and
  keeps the still-existing selection. A failed refresh keeps the list with a note.
- **Acceptance test:** E2E (assignment after paging); `tsc`.
- **Status: FIXED.**

### D-06 / RP-13: Previous / Next limited to the first 100

- **Class:** defect.
- **Implementation:** a cursor-aware walk until the review and its neighbour are known.
  "No longer in that view" is said instead of jumping to the first item.
- **Acceptance test:** E2E (more than 100 reviews).
- **Status: FIXED.**
- **Limitation:** the walk stops at 2,000 rows (20 pages); past that it reports the end.

### D-07: saved-views load failure hid the panel

- **Class:** misleading presentation.
- **Implementation:** a "failed" state with Retry.
- **Acceptance test:** RT-inbox.
- **Status: FIXED.**

### D-08: shared All open view, 403 for non-assigners

- **Class:** defect.
- **Rule:** the view stays visible but is not offered as a link to someone who cannot assign.
  Saving one for the workspace warns who can open it.
- **Acceptance test:** RT-inbox.
- **Status: FIXED.**

### D-14: Save silently missing on the second-review views

- **Class:** misleading presentation.
- **Implementation:** a one-line reason replaces the missing button.
- **Acceptance test:** `tsc`; E2E screenshot.
- **Status: FIXED.**

### D-11 / D-12: row-assign banner; bulk assign confirmation

- **Class:** misleading presentation.
- **Implementation:** the banner is styled as success or refusal and can be dismissed; a view
  change clears it. The bulk confirmation names the reviewer.
- **Acceptance test:** `tsc`; E2E.
- **Status: FIXED.**

### D-18: `/reviewer-ops/queue?view=X` lost the view

- **Class:** defect.
- **Implementation:** known view names are carried through the redirect.
- **Acceptance test:** E2E.
- **Status: FIXED.**

### D-05 / IR-E3: saved-view error contract

- **Class:** test gap + inaccurate comment.
- **Implementation:**
  - a non-P2002 insert failure propagates (500); P2002 means duplicate (409);
  - the audit is best effort (D52), not atomic, and the comment now says so.
- **Acceptance test:** IT §10 (fault-injected P1017 propagates; real duplicate gives null and 409).
- **Status: FIXED.**
- **Limitation:** the swallowed audit failure is not fault-injected: `appendPlatformAuditLog` uses
  its own client.

### D-15: bulk eligibility flag vs server

- **Class:** unverified suspicion.
- **Status: UNVERIFIED.** The two are equal in every current plan, so no fixture can make them
  differ.

### D-16: overdue membership vs display rollup

- **Class:** unverified suspicion.
- **Status: UNVERIFIED.** It needs drifted SLA data that the current sweep does not produce.

---

## E. Monitoring and escalations

### UX-07 / IR-E4: KPI colours; unsupported thresholds

- **Class:** misleading presentation + product-rule conflict.
- **Root cause:** the cards were mostly neutral, and the Metrics thresholds (20/50, 10/30, 5/20)
  had no approved basis.
- **Rule:**
  - `MONITORING_CARD_IDENTITY` maps a fixed category colour per figure, after the Workload cards;
  - severity is a worded badge only where an objective rule exists (deadline passed, due-soon
    window, critical escalation active);
  - a zero keeps its rail but shows the figure in heading ink.
- **Implementation:** a shared `MonitoringCard` for Deadlines, Metrics and Escalation analytics.
  The thresholds are **removed**.
- **Acceptance test:** RT (`team-review-tools-canonical-controls`, RT-settings tones); screenshots.
- **Status: FIXED.**

### UX-08: empty metrics dominate the page

- **Class:** misleading presentation.
- **Implementation:**
  - the API returns `samples` (decided, approved, touched, escalated, challenged, QC samples and
    failures, completed with a duration) and `windowDays`;
  - a missing figure is a small dash with its reason;
  - rates show their sample size.
- **Acceptance test:** IT §6; RT (`team-rem-c-sla-truth`).
- **Status: FIXED.**

### UX-09: Active now = 2 but the reason rows total 1

- **Class:** misleading presentation (not data corruption).
- **Root cause:** Active now counts every active escalation; the reason rows count escalations
  created in the range. Off-list reasons were also skipped.
- **Implementation:** the API adds `activeRaisedBeforeRange` and `activeOtherReasonInRange`. The
  table footer reconciles exactly, and the column reads "Active (raised in range)".
- **Acceptance test:** IT §5 (exact sum); RT-settings.
- **Status: FIXED.**

### UX-10 / E-2 / E-4: escalation table; raw-id reassign; no success feedback

- **Class:** misleading presentation + defect.
- **Implementation:**
  - one concise row (review, severity and status, reason, raised, actions);
  - only allowed moves are buttons, with one explanation per distinct refusal;
  - a Details disclosure holds summary, origin, independence and incident;
  - Reassign uses the member picker;
  - a confirmation follows each move;
  - narrow widths use a stacked layout.
- **Acceptance test:** RT-esc (picker posts the member id, one refusal line, details); E2E
  screenshots.
- **Status: FIXED.**

### E-3: deep link beyond the first 100

- **Class:** defect.
- **Implementation:** an `id` filter on the list API. The page loads the linked escalation by id
  and shows it first.
- **Acceptance test:** IT §8.
- **Status: FIXED.**

### M-R1: reminders read failure shown as "no reminders"

- **Class:** misleading presentation.
- **Implementation:** a failed state with Retry.
- **Acceptance test:** `tsc`; E2E.
- **Status: FIXED.**

### R-2 / D-2: "Select a workspace" while the context loads

- **Class:** misleading presentation.
- **Implementation:** "Loading workspace…" on every Review surface (8 places).
- **Acceptance test:** `tsc`; RT suites.
- **Status: FIXED.**

---

## F. Settings

### UX-01: policy save blocked by the missing second factor

- **Class:** setup prerequisite (presented as a dead end).
- **Root cause:** Save was disabled with no continuation, drafts were lost on navigation, and the
  factor was read only once.
- **Implementation:**
  - one concise notice with "Set up two-factor";
  - the button becomes "Set up two-factor to save", a link carrying `returnTo`;
  - the draft is kept in sessionStorage per workspace and version, restored only onto the same
    version;
  - the factor is re-read on focus and visibility;
  - server step-up is kept.
- **Acceptance test:** RT-settings (continuation, draft kept, restored and saved, not applied onto
  a changed version); IT §9 (owner without a factor: STEP_UP_ENROLLMENT_REQUIRED); E2E.
- **Status: FIXED.**

### UX-02: step-up copy excessive

- **Class:** misleading presentation.
- **Implementation:** short labels under one lead sentence. The exact governed actions, and the
  always-on and never-ask lists, are in disclosures. Enforcement is unchanged.
- **Acceptance test:** RT-settings.
- **Status: FIXED.**

### S-1 / IR-E2: SLA clear only mapping-tested

- **Class:** test gap.
- **Implementation:** none needed beyond tests.
- **Acceptance test:** IT §9, the real POST:
  - set, then database readback;
  - clear one override while the other override and the flag are kept;
  - GET readback;
  - stale version gives 409 `POLICY_VERSION_CONFLICT` and changes nothing;
  - no step-up (as after a cancel) gives 401 `STEP_UP_REQUIRED`.
- **Status: FIXED (test).**

### S-2: hours over 720 accepted by the client

- **Class:** defect.
- **Implementation:** inline errors and Save blocked with a reason.
- **Acceptance test:** RT-settings.
- **Status: FIXED.**

### S-3: Save enabled with no changes

- **Class:** defect.
- **Implementation:** "No changes to save."
- **Acceptance test:** RT-settings.
- **Status: FIXED.**

### §2.1: role-only `canEdit` vs grant-aware server

- **Class:** unverified suspicion.
- **Status: UNVERIFIED.** No custom grant fixture exists for `governance.policy.manage`; the
  server still decides every save.

### §2.2: governed-action label vs resolutions

- **Class:** unverified suspicion.
- **Status: UNVERIFIED.** The labels are generated from the shared table the gate reads
  (`reviewStepUpFlagGoverns`).

---

## G. External review

### X-1: Resend / End sessions use a page-wide flag

- **Class:** defect.
- **Implementation:** the row's `viewerCanRevoke` (the server's per-grant answer) decides Revoke,
  Resend, End sessions and token reveal.
- **Acceptance test:** existing external render suites; `tsc`.
- **Status: FIXED.**

### X-2: revoke banner shows a grant-id fragment

- **Class:** misleading presentation.
- **Implementation:** names the address instead; the bulk outcome no longer shows the fragment.
- **Acceptance test:** `tsc`.
- **Status: FIXED.**

### X-3: record-level external review on Personal evidence with a null `teamId`

- **Class:** unverified suspicion.
- **Status: UNVERIFIED.** No production path creates such a row.

### IR-E6: invite → portal → revocation tested from source only

- **Class:** test gap.
- **Already covered:** journey J12 (`e2e/review-remediation-journeys.spec.ts`) on the isolated stack
  runs the invitation in the UI with step-up, the recorded invitation e-mail opening the portal, and
  renewal.
- **Added:** the revocation leg in J12:
  - a confirmed Revoke in the invitation drawer;
  - the database reads `REVOKED`;
  - the notice names the address (X-2);
  - opening the same recorded link afterwards is refused: the portal says "This invitation was withdrawn"
    and shows no dashboard.
- **Limitation:** the portal runs on the web origin of the isolated stack, not on a separate portal
  host.
- **Status: FIXED (test gap closed).**

---

## H. Context

### UX-12: Team context vs internal workspace architecture

- **Class:** product-rule conflict + defect.
- **Implementation:** see `TEAM-CONTEXT-CONTRACT.md`.
  - the server resolves the one entitled Team workspace when the pointer is empty or stale;
  - SurfaceGate offers the switch instead of an upgrade prompt;
  - no Review surface asks the user to select a workspace while the context loads;
  - the stale runbook is corrected.
- **Acceptance test:** IT §11: single candidate, two candidates, own Team plan, explicit own space.
- **Status: FIXED.**

### CTX-2: reviewer-intelligence console (`/investigation/reviewers`) for a Team user

- **Evidence:** reproduced on the isolated stack, with a Team owner on their Personal workspace. The
  page did **not** stay on "loading workspace…" as first recorded. It shows the not-found page. The
  web route is in `ENTERPRISE_ONLY_ROUTE_IDS` (`routeRegistry.ts`), and the API refuses with
  `refuseUnlessEnterpriseOrganization` (product decision DEC-11: the console is an Enterprise
  organization tool).
- **Root cause:** the first record inferred the symptom from `useTeamId` without reproducing it. The
  route gate answers first.
- **Class:** misleading record, now corrected. It is not a Team defect.
- **Rule:** the console stays Enterprise-only. This closure grants no new permission.
- **Acceptance test:** E2E C6 checks that the Team review surfaces (Inbox, Monitoring, Review
  settings) contain no link to `/investigation/reviewers`.
- **Status: RULE.**

### CTX-3: direct `/reviewer-ops/:id` links into another workspace

- **Evidence:** reproduced on the isolated stack. A member of two Teams, with Team A active, opened a
  review of Team B and saw "This is not available. It may have moved, or your role may not include
  it. Retry". Retry could never succeed.
- **Root cause:** the review page reads only in the active workspace, and nothing could say where a
  review lives.
- **Class:** defect.
- **Intended behaviour:** the page names the workspace that holds the review and offers the switch.
  Nothing moves until the person chooses.
- **Implementation:**
  - `GET /v1/reviewer-ops/reviews/:id/location` answers `{ workspaceId }` only to someone who could
    open the review there. That means an ACTIVE member (the same `evidence.read` admission as the
    review read), whose plan includes record review, with the record in reach.
  - Every other case (unknown id, non-member, revoked member, a plan without review, a record closed
    by a restricted case) gets the same 404 body.
  - The route moves nothing.
  - The page (`reviewLocationOffer`) offers the switch only for a workspace among the viewer's own
    server-authorized context options. The switch goes through the existing context-switch route
    and its own authorization.
- **Acceptance tests:**
  - IT §12 covers the member answer, the pointer left unchanged, and identical 404s for an unknown
    id, a non-member, a FREE workspace and a revoked member.
  - `review-location-offer.render.test.tsx` checks:
    - the offer and its switch, with nothing moving before the click;
    - a 404 leaves the ordinary error;
    - no offer outside the viewer's options.
  - E2E C6 runs the full journey on the real stack: the offer, the pointer unchanged until the
    click, the switch, and the review opening.
- **Before the fix:** the location route does not exist at `2f880881a`, so the member's request is
  404 and the page has only the dead-end error. Probe evidence was captured on the `2f880881a` build.
- **Status: FIXED.**

---

## I. Evidence quality

### IR-E1: "200 % zoom" was simulated

- **Class:** evidence error.
- **Implementation:** this closure labels its run exactly. The journey first tried Chromium with
  `--force-device-scale-factor=2` in a 1440 × 900 window, but the test runner's viewport emulation
  overrode the flag. The method actually recorded (`scale200-method.json`) is a **720 × 450 CSS-px
  viewport at device scale factor 2** (innerWidth 720, DPR 2). That is the layout a 200 % zoom
  produces; it is **not** the browser's zoom control.
- **Status: FIXED (labelling).**
- **Limitation:** the browser's own zoom control cannot be operated by automation here (the
  extension refuses zoom shortcuts, and Playwright key events do not reach the browser UI).

### IR-E5: AUDIT.md omitted deferrals

- **Class:** evidence error.
- **Implementation:** this register is the primary report and lists every item. The PR #14
  AUDIT.md is historical and unchanged.
- **Status: FIXED.**

### UX-13: skip link visible in screenshots; header position

- **Class:** unverified suspicion → refuted.
- **Evidence:**
  - `.app-skip-link` is translated off screen and shown only on `:focus` / `:focus-visible`
    (`app-shell-v2.css:2327-2357`);
  - the screenshots were full-page captures that focus the page and stitch fixed and sticky
    elements, which is why the header appears mid-page;
  - E2E checks that the skip link is off screen when not focused, visible when focused, and that
    the header stays at the top while scrolling.
- **Status: FIXED (refuted with evidence).**

### IR-E6b: bulk partial failure not exercised in the browser

- **Class:** test gap.
- **Implementation:** E2E bulk action with one refused row: failed rows stay selected, "Retry
  failed" is offered.
- **Status: FIXED (test).**

---

## J. Production check of the released closure (2026-11-30)

The released closure (`a340dbb2e`, same tree as `43e79f135`) was opened read-only in the owner's
Chrome: Inbox, Review tools, review `0354b0ce…`, Monitoring (Deadlines, Escalations, Workload,
Metrics) and the three Review settings sections. Nothing was changed. The register items above
showed as recorded. The check found three more items:

### PC-1: "Claim it" offered on a review that cannot be claimed

- **Provenance:** production review `0354b0ce…`: in review, nobody assigned.
- **Class:** misleading presentation.
- **Evidence:** the decision panel said "Nobody holds this review yet. Claim it, or ask an owner or
  admin to assign it". The Next step offered only "Assign a reviewer". The API offers Claim only on
  a QUEUED review (`claim: … stage !== "QUEUED" ? "invalid_transition"`).
- **Root cause:** the panel's sentence was fixed text, not derived from the action map.
- **Intended behaviour:** the sentence names only an action the page offers.
- **Implementation:** `unassignedGuidance(actions)` in `DecisionLineagePanel.tsx`:
  - Claim when claim is offered;
  - else "Assign a reviewer" when assignment is offered;
  - else who can assign.
- **Acceptance test:** RT-states, "an unassigned review already in review names only the action
  offered". Against the old sentence: 1 of 8 fails. After the fix: 8 of 8 succeed.
- **Status: FIXED.**

### PC-2: coding cannot be set up again once every schema is archived

- **Provenance:** production Review settings → Coding schemas (owner's screenshot and read-only
  DOM, `a340dbb2e`).
  - "6 visible in this workspace."
  - All six defaults are v1 **Archived** (Compliance Audit and General Evidence Review are the
    first two rows).
  - "Seed 6 default schemas" is disabled.
  - The review card said "No coding schema is installed in this workspace yet" and linked there.
- **The disabled condition, from code and browser state:**
  - In `review/schemas/_section.tsx` at `a340dbb2e`,
    `missingDefaults = DEFAULT_SLUGS.filter(slug => !rows.some(r => r.slug === slug)).length`
    counts a slug as present **whatever its status**.
  - All six slugs have a row, so `missingDefaults = 0`, the reason is "All six default schemas are
    already in this workspace.", and the button renders `disabled={seedReason !== null}`.
  - The production DOM showed exactly that: `disabled`, and `data-disabled-reason` with that text
    (`tx-evidence/pc2-production/seed-button-state-a340dbb2e.json`).
  - No plan, entitlement or second-factor condition is involved.
  - The server mirrors it: `seedDefaultSchemas` skipped any slug with a row of any status, so
    reseeding never recovered an archived default.
- **Class:** defect (dead end), plus misleading presentation.
- **Root cause:** four rules combined:
  - seeding treats any existing row of a default as held (T-134);
  - archiving is one-way;
  - custom publishing is retired (410);
  - binding accepts only PUBLISHED.
  A workspace with every schema archived had no usable template and no way to get one.
- **Intended behaviour:**
  - An authorised schema author can always obtain a usable published default template.
  - History is never deleted, a template is never silently unarchived, and a version a review
    already uses is never rewritten.
  - The wording says what will happen.
- **Implementation:**
  - **Server** (`seedDefaultSchemas`, `POST /v1/coding/schemas/seed-defaults`; no new route):
    - A default with no published version is installed again as a **new version (v+1),
      published**. The archived version stays archived and unchanged, and workflows bound to it
      keep their pinned `codingSchemaId` and `codingSchemaVersion`.
    - This happens when a template is asked for by name (optional body `slugs`, catalog slugs only,
      otherwise 400 `CODING_SCHEMA_SLUG_INVALID`), or for the whole catalog only when nothing in
      the workspace is published.
    - With any published schema, the bulk call is a no-op for existing slugs (T-134). The response
      reports `restored`.
  - **Schemas page:**
    - The bulk button reads **"Install default templates"**, with a line stating exactly what it
      will do. For example: "Nothing here is published. Installing creates a new published version
      of the 6 archived templates. Archived versions, and reviews coded with them, stay as they
      are."
    - An archived default with no published version offers **"Install again"** on its row (latest
      version only). It opens a confirmation that names the archived version and says reviews keep
      it.
    - When nothing needs installing, the disabled reason says where to go: "Every default template
      is installed. To use an archived one again, choose Install again on its row."
  - **Review card:** "No coding schema is published in this workspace."
- **The four states, reproduced and resolved:**

| State | Before | After | Tests |
|---|---|---|---|
| 1. No schemas | Install all six | "Install default templates", plan "Installs the 6 default templates…" | RT case 1; E2E C1 (install → back → bind) |
| 2. Published defaults | Disabled | Disabled: "Every default template is installed." Published rows offer Archive | RT case 2; IT "one published" |
| 3. All archived (production) | **Dead end** | Bulk install creates v2 of each, published; v1 stays archived | RT case 3; IT "all archived"; **E2E C7: install → back to the review → bind → 4 fields → save → reload → value persisted, stored on v2** |
| 4. Mixture (two archived, four published) | Archived ones unrecoverable | Bulk stays off and says why; "Install again" on an archived row creates its v2; a review coded on v1 keeps v1 | RT case 4; IT "mixture" (pin unchanged); **E2E C8: Install again → confirm → v2 → bind → fields** |

- **Acceptance tests:**
  - **IT section 13**, five cases: all archived; one published; mixture with a coded review's pin;
    catalog names only; a VIEWER refused. Against the base service, the restore cases fail.
  - **RT** `team-f-coding-schema-actions`: six cases; T-134's original case is kept inside the
    mixture case.
  - **E2E** C1, C7, C8 on the isolated stack (web build `He8iQzoe_-vRcFUFvjlKk`).
- **Status: FIXED.** Coding setup is no longer a dead end in any of the four states.
- **Production consequence:** nothing is installed automatically. The owner's workspace stays all
  archived until the owner presses "Install default templates" (or "Install again" on a row).

### PC-3: the Copilot sends a Team owner to a switch that does not exist

- **Provenance:** production review page and Settings → AI & assistance.
- **Class:** misleading presentation, plus a product decision.
- **Evidence:**
  - The Copilot card said "An owner can change this in Settings → AI".
  - The owner's Settings → AI (a personal workspace on the Team plan) lists Support assistant,
    Capture assistance and Evidence categorization, with no Reviewer Copilot switch.
  - That switch is rendered only in the organization governance view (`GOVERNANCE_TOGGLES`).
  - `reviewerCopilotEnabled` defaults to false.
- **Root cause:** the sentence assumed every workspace has the organization governance view.
- **Implementation:** `policySwitchHere` on `ReviewerCopilotPanel`, true only in an ORGANIZATION
  workspace. Elsewhere the card says "The Reviewer Copilot is not turned on for this workspace, and
  its AI settings do not offer a switch for it."
- **Acceptance test:** RT `copilot-availability`, the Team case (no "Settings → AI") and the
  organization case.
- **Status: FIXED (presentation).**
- **PC-3b, OPEN-DECISION:** should a Team owner be able to turn the Reviewer Copilot on? The API
  policy accepts the switch, and Team is a paid plan. But the self-managed AI page does not offer
  it, and offering it is a packaging choice. Consequence until decided: the Copilot stays off for
  Team workspaces, and the card now says so.

---

## K. CI and release findings (2026-11-30)

### CI-1: the updated-report journey reads its count from arbitrary log text

- **Class:** defect (CI).
- **Evidence:** two runs were failed in which every journey test succeeded (65 of 65):
  - PR 16 on `0a56b3ee6`: a register line in the PR diff;
  - the push on `43e79f135`: that commit's message.
- **Root cause:**
  - the guard takes the last "<n> passed" anywhere in `/tmp/journey.log`;
  - the JSON reporter wrote into that same stdout;
  - its metadata embeds the commit message (push) and the PR diff (pull_request).
- **Interim:** the empty commit `a340dbb2e` (tree `7afb753f…`, identical to `43e79f135`) re-ran
  the checks. That retried CI; it did not fix the parser.
- **Repair (prepared):** PR 17 (`ci/journey-json-result`, `ffd464b70`):
  - the JSON report goes to its own file;
  - `scripts/ci/playwright-json-result.mjs` reads only `stats`, with the same rule: no failure, at
    least 55 expected;
  - test `services/api/test/ci-playwright-json-result.test.ts`.
- **Status: OPEN-DECISION.** It changes a CI workflow, which the standing instructions exclude
  unless the owner decides. Consequence until merged: any change whose diff or commit message
  holds "<n> passed" text fails that check.

### CI-2: nightly uc1-browser-acceptance failed on `43e79f135`

- **Evidence:** schedule run 46346959318, job windows-acceptance.
  - Chocolatey's feed answered 504 Gateway Timeout, so `memurai-developer` was not installed
    ("installed 0/0 packages").
  - The step's `$LASTEXITCODE` guard did not fire.
  - The API's readiness refused (`readyz.redis_not_ready`, ECONNREFUSED 127.0.0.1:6379).
  - The harness stopped before either browser ran. No acceptance assertion executed.
- **Baseline:** every earlier uc1 run succeeded; the last was on `88533611e`.
- **Re-run:** attempt 2 of the same run, same tree, succeeded. Chrome and Edge acceptance and the
  gate all passed.
- **Status: NOT A REGRESSION.**
- **FOLLOW-UP (CI):** the install guard should fail the step when Chocolatey installs nothing. Not
  changed here, because it is CI infrastructure.

### CI-3: the coding panel registered for the decision boundary after its fields were usable

- **Found by:** PR 18's ci run 46431212874 (build-test, "Test — web").
  - All 5 failures were in the IR-02 closure block of `coding-ir-refresh-and-flush.render.test.tsx`.
  - The same file had failed once locally during development (disclosed in TEST-RESULTS).
  - Every other run of it had succeeded.
- **Class:** defect (product: a race in the decision-submission boundary), plus a test-hygiene
  defect.
- **Diagnosis:**
  - **First hypothesis, starvation against RTL's 1 s default.** Disproved. With generous limits,
    the passing tests took at most 274 ms. The failing ones sat for the whole wait and the awaited
    condition never happened (2 of 32 concurrent runs; 1 of 24 at the default).
  - **Both failure shapes had one cause.** `panelFlushers` was empty while a panel was mounted:
    - `flushPendingCoding()` found no flusher, so the typed note was never sent;
    - `recorded()` saw no panel and released at once.
  - **Root cause.** The registries the boundary reads were filled in **passive** effects:
    - the panel flusher;
    - each field's commit and intent;
    - the context reset that clears `editingRef`.
    The field DOM is committed when the coding read resolves, and passive effects run later, in a
    separate task. In that gap a submission found no panel and skipped the coding flush. A late
    context reset could also wipe an edit already started.
  - The window is tiny for a person, but it is a correctness hole in the boundary that guarantees
    "no edit is left out of the round".
- **Fix:**
  - **Product:** `CodingPanel.tsx` registers all four in `useLayoutEffect` (React 19.3, client
    component), in the commit that shows the fields.
  - **Test hygiene:** every submission the test file opens is released in `afterEach`, so one
    failure can no longer cascade through the block.
  - No timeout was raised. A 5 s budget tried during diagnosis was removed.
- **Acceptance test:**
  - The same concurrent harness at the default budget: 112 of 112 runs succeeded, slowest test
    286 ms.
  - A source contract in the same file pins the four layout effects.
- **Status: FIXED.**

### CI-4: a database refusal was retried as a storage 5xx (blocked the release of `4bad90433`)

- **Evidence:** schema-reproducibility push run 46472869728 on `4bad90433`, job clean-db-boot,
  step "API integration suite": 1 of 640 files failed, 1 of 6,414 tests.
  - The failing test: `closure3-redaction-page-preview-storage` › "the database refuses the READY
    write after the upload…".
  - The error: `DriverAdapterError: new row for relation "redaction_page_previews" violates check
    constraint "c3pv_no_ready_508ec712"`.
  - The file took 13.6 s, so this was not a timeout.
  - Every earlier step succeeded: migrate, drift check and createdb.
- **Consequence:** deploy-images never built images; its gate answered
  `WAITING_FOR:schema-reproducibility` and then skipped. backend-release had no image to release.
  Production API, worker and web stay at `a340dbb2e`.
- **Class:** application defect (worker), surfaced by a randomised test. **Not a migration or
  schema failure, not runner trouble.** It is not a regression of this closure: neither the
  processors nor the test changed between `b1e67b6ab` and `4bad90433`. The classifier dates from
  `3408ca6f0` (2026-11-19).
- **Root cause:** the page-preview and derivative processors decided "retry" with a bare
  `/5\d\d/` match on the error message.
  - The test names its check constraint after a random 8-hex tag. This run's tag `508ec712`
    contained "508", so the database refusal was classified as a storage 5xx.
  - The claim was released and the error rethrown, instead of the row being failed
    `renderer_failed`.
  - The pull_request run of the same commit (46449603563) drew another tag and succeeded.
  - The same misclassification affects any non-transient error whose message holds such digits,
    for example a key or an identifier.
- **Reproduction (local, live PostgreSQL + MinIO Object Lock):** the test with its tag pinned to
  `508ec712` fails with the identical error. With the tag `a1b2c3d4`, it succeeds.
- **Fix (local commit `733c1297f` on `fix/redaction-transient-classifier`, NOT pushed):**
  - `services/worker/src/redaction/transient-store-error.ts` holds one classifier for both
    processors. A 5xx counts only as a standalone status code.
  - The test's constraint name always contains `508_`, so the case no longer depends on chance.
  - Unit cases cover both directions.
  - No assertion was weakened and no timeout changed.
- **Acceptance test:**
  - The strengthened integration test fails against the old processor every time, and succeeds
    with the fix.
  - The redaction integration files pass: closure3 storage 10/10, family-redaction 14/14,
    workers-remediation-rem3 14/14.
  - Worker unit tests pass: all 183 files.
  - Worker typecheck, lint and the architecture audit pass, as do the 7 audit and architecture
    test files.
- **Status: FIX PREPARED; awaiting the owner's approval to push it.** The release of the closure
  is BLOCKED until a commit containing it passes the required workflows on main.

---

## The owner's read-only reconciliation plan (RP-7)

Run on the production host, inside the API container. The plan step writes a file and changes
nothing:

```
pnpm --filter proovra-api ops:review-remediation-reconcile plan --out /tmp/review-plan.json --team <owner workspace id>
```

The plan lists every affected record by id: the escalation(s) of review
`8e8db933-f972-4423-98b0-11f7eb0096ed` appear under the legacy categories. It also prints its
SHA-256 `planHash`.

Applying needs that hash and an explicit category list, and is **not** done without the owner's
specific approval.
