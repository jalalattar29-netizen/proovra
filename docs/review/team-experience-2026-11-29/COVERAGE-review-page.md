# Review detail page — control inventory (source-led)

Checkout: `D:\pw\tx` @ `88533611e`. Source only; no prior audit material consulted; nothing executed.
Paths are relative to `D:\pw\tx`. `page.tsx` = `apps/web/app/(app)/reviewer-ops/[reviewId]/page.tsx`;
`_c/` = `apps/web/app/(app)/reviewer-ops/[reviewId]/_components/`; `routes.ts` = `services/api/src/routes/reviewer-ops.routes.ts`;
`rw-routes.ts` = `services/api/src/routes/reviewer-workspace.routes.ts`.

Legend: **CBC** = CONFIRMED-BY-CODE, **SUS** = SUSPECTED (what would confirm it is stated).

---

## 0. Data loads behind every control

| Read | Client | Server | Notes |
|---|---|---|---|
| Workspace projection | `page.tsx:346-366` `GET /v1/reviewer-ops/workspace/:id` | `routes.ts:1045-1173`, `requireReviewerActor(..,"BASIC_RECORD_REVIEW")` + `requireWorkflowInReach`; `viewer` from `computeViewerActions` (`reviewer-operations-engine.service.ts:850-1006`), `handoff` from `computeReviewHandoff` (`review-handoff.service.ts:166-208`) | 403 sets `accessEnded` and withdraws all actions (`page.tsx:461-468`) |
| Decision lineage | `_c/DecisionLineagePanel.tsx:420-449` `GET .../decisions` | `routes.ts:3182-3423` (`"history"` capability) | lifts `DecisionsSummary` to page (`onLoaded`) → `mayDecide/mayAdjudicate/nextAction` |
| Coded verdicts (advisory) | `page.tsx:372-401` `fetchCodingState` | `rw-routes.ts:797-860` | silent on error |
| Notes | `page.tsx:1403-1426` | `routes.ts:2906-2988` | see §7 |
| Coding | `ReviewCodingSection.tsx:140-198` + binding panel's own read `CodingSchemaBindingPanel.tsx:111-144` | `rw-routes.ts:797-860` | the `/coding` GET is issued twice per load (binding panel + section) |

Every action calls `reloadAll()` (`page.tsx:404-407`) → workspace reload + `panelsVersion++` → lineage, notes, coding, coded-verdicts re-read. A refusal of `post()` also reloads (`page.tsx:451`); reassign/escalate refusals do not reload.

---

## 1. Header

| Control | file:line | Visible / eligible when | Handler → API | Server | Feedback | Defect candidates |
|---|---|---|---|---|---|---|
| Back link | `ReviewPageHeader.tsx` BackLink; guard `page.tsx:975-985` | always | `router.push(href)`; if `hasUnsavedCoding()` → `LeaveUnsavedCodingDialog` | — | dialog | OK |
| Lifecycle word ("Escalated" etc.) | `page.tsx:998-1000` | always | — | `lifecycleState` from `buildWorkflowProjection(..,{hasOpenEscalation})` (`reviewer-operations-engine.service.ts:1024-1026`) | text | Note: ANY active escalation (incl. automatic overdue sweep / administrative, which force nothing) renders lifecycle "Escalated" — the word does not tell the user whether decision eligibility changed. Wording only (SUS of confusion). |
| Escalation summary link | `page.tsx:1021-1030` | `openEscalation` present | `<Link>` to `/reviewer-ops/sla?section=escalations&escalationId=` | — | navigation | **CBC: bypasses the unsaved-coding guard** — the capture handler matches only `a[data-review-back-link]` (`page.tsx:978`). |
| Governing deadline / priority / Paused | `page.tsx:1003-1015` | per data | — | — | text | OK |
| Assignee | `page.tsx:843-852,1018-1020` | always | — | identity from `loadReviewerIdentities` (`routes.ts:1139-1148`) | "You"/name/"Unassigned"/access-ended | OK |
| Open evidence | `page.tsx:1031-1038` | always | `<Link href=/evidence/:id>` | — | navigation | **CBC: unguarded in-app navigation** (same selector issue, `page.tsx:978`); a pending/failed coding save is abandoned silently (`beforeunload` does not fire for client-side routing). |
| Copy ID | `_c/CopyIdButton.tsx:13-35` | always | `copyWithFeedback` | — | polite status text | OK |
| Focus mode toggle | `page.tsx:1040-1049`, handler `533-539`, key F `548` | always | `router.replace(?mode=focus)` | — | layout swap | **SUS**: not wrapped in `guardedLeave`; the two layouts render `ReviewCodingSection` at different tree positions (`page.tsx:1108` vs `1181`) so it remounts. Blur normally commits text first, but an in-flight save's follow-up `read()` belongs to the unmounted instance (`ReviewCodingSection.tsx:179` `alive.current`), so the remounted panel may show the pre-save value until the next refresh. Confirm by toggling focus during a slow save. |
| All deadlines (details) | `page.tsx:1054-1069` | `deadlineRows.length>0` | native `<details>` | — | list | OK |
| Assistant | `ReviewPageHeader.tsx:108-113` → `components/ai/AssistantInlineEntry.tsx:28-64` | only once the widget announced `available` | `requestAssistant(!open)` | — | panel | OK. Minor: page still applies `review-launcher-clearance` bottom padding (`page.tsx:970`, `review-surfaces.css:623`) although the inline entry suppresses the floating launcher. |

---

## 2. Next step bar (`_c/InspectorActions.tsx`) and Previous / Next item

Primary selection: `nextStepPrimary` (`_c/inspector-model.ts:446-465`): assign_second_reviewer (handoff + reassign) > adjudicate > record_response > start > decide. Blocked line: `mainBlockedReason` (`inspector-model.ts:345-354`) only when no primary.

| Control | file:line | Visible when | Handler | API / server | Feedback | Defect candidates |
|---|---|---|---|---|---|---|
| Go to decision / Go to adjudication | `InspectorActions.tsx:148-160` | `primary` decide/adjudicate | `goToDecision(null)` → `focusRequest` + `scrollIntoView` (`page.tsx:495-501`) | none | focus moves to first open radio (`DecisionPanel.tsx:147-164`) | OK |
| Start review | `InspectorActions.tsx:161-174` | `actions.start.allowed` | `post("start")` | `routes.ts:1466-1489`; viewer rule `reviewer-operations-engine.service.ts:910-918` | notice "Review started." | OK |
| Record response | primary | `record_response.allowed` (assignee & stage NEEDS_MORE_INFO, `engine:922-928`) | `ReviewerReasonModal` RECORD_RESPONSE → `post("record_response",{note})` | `routes.ts:1607-1631` (`BoundedNote` optional) | `describeOutcome("record_response", null)` → "Response recorded." (route returns no `outcome`) | OK |
| Assign an independent second reviewer | primary | `handoffAwaitsManager` (`HandoffBanner.tsx:56-64`) — requires staffing ≠ `no_eligible_reviewer` | `ReassignDialog handoff` | `routes.ts:1431-1460` → `assignReviewerToWorkflow` | "Second reviewer assigned." | OK |
| Pause / Resume (one slot) | `InspectorActions.tsx:95-99,181-194` | `pause.allowed && !paused` / `resume.allowed` (`engine:891-900`) | Pause → reason modal → `post("pause",{pausedReason})`; Resume → `post("resume")` | `routes.ts:1490-1520` (`BoundedNote.max(400)`), `1545-1572` | notice; refusal stays in modal (`page.tsx:1239-1259`) | OK |
| Reassign | `InspectorActions.tsx:195-206` | `reassign.allowed && primary≠assign_second_reviewer` | `ReassignDialog` (§6) | `routes.ts:1431-1460` | "Review reassigned." | **CBC (wording, one-member workspace)**: after the only member records FIRST under a requirement, the blocked line shown is `REASON_SENTENCES.same_reviewer_blocked` = "A different reviewer must make the second decision — reassign it." (`inspector-model.ts:142-143`) and Reassign is still offered (owner holds `review.assign`, `engine:931-939`), but the dialog can only say "No other eligible reviewer is available" (`InspectorDialogs.tsx:249-253`). Dead-end advice. Label "Reassign" is also used for an unassigned review (no "Assign"). |
| Reopen | `InspectorActions.tsx:207-219` | `reopen.allowed` (`engine:961-965`) | reason modal REOPEN → `postReopen` (`page.tsx:761-791`) step-up | `POST /v1/review-operations/evidence/:id/decision {REOPEN}` (`review-operations.routes.ts:303-...`) | "Review reopened…" | OK |
| Escalate | `InspectorActions.tsx:220-231` | `fromViewer ? actions.escalate.allowed : canEscalate` (server rule `engine:968-975`: any reviewer-capable member on an open review, even with an escalation open) | `EscalateDialog` (§5) | `routes.ts:1824-1885` | "Escalation raised." | see §5 |
| Request independent review | `InspectorActions.tsx:232-243` | `fromViewer && request_independent_review.allowed` (`engine:979-988`) | `RequestIndependentReviewDialog` | `routes.ts:1896-1958` | `REQUEST_INDEPENDENT_REVIEW_SUCCESS` | see §5 (no withdraw path) |
| More → Archive review… | `InspectorActions.tsx:248-266` | `archive.allowed && envelope BULK_ACTIONS` | `ArchiveDialog` → `postArchive` step-up (`page.tsx:729-754`) | `routes.ts:2211-2282` (BULK_REVIEW_OPERATIONS + `requireReviewerBulkCapable` + `precheckLifecycleTransition` CLOSE) | "Review archived." | Archive is refused (`engine:956-957` `second_review_pending`) while `second_required` → in a one-member workspace a pending FIRST cannot be closed either (see §3.4). |
| "There is nothing for you to do…" | `InspectorActions.tsx:138-142` | nothing offered | — | — | text | OK |
| Previous / Next item | `page.tsx:935-965`, `moveInView` `508-531`, keys J/K | `fromView` set | `GET /v1/reviewer-ops/queue?queue=<view>&limit=100` then `router.push` | `routes.ts:841-...` | "No more reviews in this view." / failure alert | **CBC**: only the first 100 rows are fetched (`page.tsx:514`); a review not in that page gives `at=-1` → Next jumps to row 0, Previous reports "No more reviews in this view." (`page.tsx:519-522`) — inaccurate end-of-view. Guarded by `guardedLeave` (OK). |

---

## 3. Record decision card (`_c/DecisionLineagePanel.tsx`, `_c/DecisionPanel.tsx`)

### 3.1 Controls

| Control | file:line | Visible / enabled when | Handler / API | Server | Feedback | Defects |
|---|---|---|---|---|---|---|
| Decision radios Approve / Reject / Request information | `DecisionPanel.tsx:297-342` | form shown when `!conflict && mayDecide` (`DecisionLineagePanel.tsx:571`); `mayDecide` = nextAction submit_first/second AND one verdict action allowed (`page.tsx:483-487`); each radio enabled = `actions[VERDICT_ACTION[c]].allowed` (`DecisionPanel.tsx:125-132`) | `pick()` | viewer rule `engine:874-890` mirrors authority | closed reasons printed once (`343-347`) | OK. Keyboard radio group correct. |
| Rationale | `DecisionPanel.tsx:357-375` | form shown | `slice(0,4000)` | `CreateDecisionBody.rationale max(16000)` (`routes.ts:3158`) then authority `rationale_required` / `rationale_too_long` / forbidden wording (`review-decision.service.ts:708-719`); route pre-screens overclaim (`routes.ts:3454-3458`) | counter "n/4000. Required." | OK |
| Category | `DecisionPanel.tsx:377-391` | form shown | optional reasonCode | `ReasonCodeSchema` identical list (`routes.ts:3141-3151`) | — | OK; adjudication defaults to REVIEWER_DISAGREEMENT (`134`). |
| Consequence line | `DecisionPanel.tsx:403-407`, `inspector-model.ts:402-429` | choice made | — | — | text | OK |
| Assessment-mismatch note | `DecisionPanel.tsx:88-95,409-413` | coded REVIEWER_VERDICT differs | — | — | advisory | OK |
| Submit ("Record approval" …) | `DecisionPanel.tsx:441-458` | `ready` = choice open + rationale (`210`) | `submit()` → host `postDecision` (`page.tsx:575-640`): coding boundary → step-up → `POST .../decisions` | `routes.ts:3428-3549`: `requireReviewerActor` BASIC_RECORD_REVIEW, `requireReviewerCapable`, reach, dry-run `precheckReviewDecision` BEFORE step-up, `enforceReviewActionGate`, then `recordCanonicalReviewDecision` (one transaction, row lock `review-decision.service.ts:375`, conditional projection write `792-804`) | success notice from `outcome`; refusal "Not recorded: …" + missing coding labels; draft kept | OK. Double-submit guarded (`submittingRef`, boundary single-flight). |
| Kept draft (read-only textarea) | `DecisionLineagePanel.tsx:483-501` | refusal then the form disappears | — | — | text | OK |
| "Assign second reviewer" (pending block) | `DecisionLineagePanel.tsx:662-675` | pendingIndependent && !handoffShown && reassign && !nobodyEligible | `setDialog("assign_second_reviewer")` | `routes.ts:1431` | — | OK |
| Members & access link | `DecisionLineagePanel.tsx:674`, `HandoffBanner.tsx:49-53` | nobodyEligible | link | — | navigation | **CBC**: unguarded navigation (not covered by the back-link capture). |
| Adjudication radios / submit | `DecisionPanel.tsx` mode=adjudication; `DecisionLineagePanel.tsx:706-715` | conflict && mayAdjudicate (`page.tsx:488-492`) | same POST | authority `review-decision.service.ts:598-637` (OWNER/ADMIN, made neither decision) | "Adjudication recorded…" | see 3.5 |

### 3.2 Step-up interaction
`stepUp.runStepUpAction` wraps the decisions POST (`page.tsx:602-608`); the route answers authorization first (`routes.ts:3489-3502`) so a refused verdict never prompts. Cancel → `stepUpCancelMessage` (`page.tsx:627`); coding boundary released in `finally` (`page.tsx:633-637`). REQUEST_INFO is not wrapped by the coding boundary (`page.tsx:591`). OK.

### 3.3 Coding submission boundary (`beginCodingSubmission`)
`CodingPanel.tsx:225-255`: module-global single flight; `flush()` commits edited/queued fields and waits (≤20 s, `CODING_FLUSH_TIMEOUT_MS` `138`); not-stored fields → page returns `codingHoldMessage` (`page.tsx:597-598`) and the decision is NOT sent; `recorded()` keeps Coding paused until a coding read settles (`codingReadSettled`, `263-270`) or 10 s. Server side the decision takes the workflow row lock that coding writes also take (`review-decision.service.ts:375`) and snapshots coding only when it finalizes (`806-814`). No defect found. Minor: a second submission within the "recorded" window is refused with "A decision is already being recorded…" (`page.tsx:593`).

### 3.4 Independence / second-review explanation — exactly how the text is computed

**Client text.**
- "Two decisions are needed because <cause>[ (<name>, <date>)]: yours is recorded first and stays pending until a different reviewer confirms it." — `describeSecondReviewRequirement` (`packages/shared/src/review-decision-copy.ts:99-124`), called from `DecisionLineagePanel.tsx:548-557` only when NOT conflict and NOT `pendingIndependent` (i.e. state `first_required`, or `second_required` for the viewer who gives the second decision → "This is the independent second decision…", `copy.ts:112-114`).
- `<cause>` = `SECOND_REVIEW_CAUSE_LABELS[secondReview.cause]` (`copy.ts:31-43`); for `legacy_escalation` the clause is literally **"an escalation raised before 27 Nov 2026 requires it"** (`copy.ts:35`). Name/date come from `secondReview.escalation.requestedByName/requestedAtUtc` (`routes.ts:3387-3397`, `displayNameOf(createdByUserId)`).
- " Nobody else is eligible to confirm it yet — invite a member with review permission, then assign the second review." — appended when `eligibleReviewerCount === 0` (`copy.ts:116-118`); otherwise "N reviewer(s) are eligible to confirm it." The panel passes `eligibleReviewerCount` only when state ≠ `second_required` (`DecisionLineagePanel.tsx:555`).

**API fields.** `GET .../decisions` → `secondReview = { required: current.secondReviewRequired, cause: current.secondReviewReason, escalation: current.secondReviewEscalation+names, eligibleReviewerCount: eligibleSecond, staffing }` (`routes.ts:3384-3401`), where
`independentReviewerCount = countEligibleSecondReviewers({teamId,evidenceId}, current.firstReviewerUserId ?? (state==="first_required" ? wf.assignedToUserId : null))` only while the round is open, and `eligibleSecond = secondReviewRequired ? independentReviewerCount : null` (`routes.ts:3363-3370`). `countEligibleSecondReviewers` (`review-handoff.service.ts:113-132`) counts ACTIVE members other than the excluded one passing `assertReviewAssigneeEligible` (capability `evidence_request.review` + evidence reach + review placement only when the explicit workspace policy/contract requires it, `assignee-eligibility.ts:110-122`).

**Server rule (who needs an independent second decision).** `current` = `loadCurrentRoundDecisionState` (`review-decision.service.ts:1248-1301`): `governing = live.required ? live : roundSecond.required ? roundSecond : live`, where
1. `live` = `requiresSecondReview` (`services/api/src/services/evidence-review/second-review.service.ts:44-124`), first match wins:
   a. stored status ESCALATED with `escalationReason === "reviewer_disagreement"` → `workflow_escalated`;
   b. an ACTIVE (OPEN/ACKNOWLEDGED/REASSIGNED) escalation whose `escalationIndependenceCause` ≠ null (highest severity, then newest) → its cause;
   c. stored status ESCALATED (non-disagreement) whose setting escalation (newest ESCALATED event's `escalationId`, `escalationThatSetStatus` 127-142) is missing/unknown or has `requires_independent_review IS NULL` → `legacy_escalated_status` (`legacyEscalatedStatusForces`, `packages/shared/src/review-decision-state.ts:303-308`);
   d. ANY active legal hold on the evidence → `active_legal_hold`;
   e. ANY `requiresRedaction` visibility decision → `redaction_required`;
   f. `workspaceGovernancePolicy.reviewRequiresIndependentApproval` → `workspace_policy`.
2. `escalationIndependenceCause` (`review-decision-state.ts:253-264`): reason INTEGRITY_RISK / VERIFICATION_MISMATCH → `integrity_escalation` (always, even if flag false); flag `true` → `independent_review_requested`; flag `false` → none; **flag NULL (legacy, pre-migration `20281127120000`) → `legacy_escalation` for EVERY escalation except one with `createdByUserId == null` AND reason in {REVIEW_OVERDUE, FIRST_REVIEW_OVERDUE, COMPLETION_OVERDUE, WORKFLOW_STALLED}** — i.e. any person-raised pre-change escalation of any reason, and any creator-less non-sweep escalation, still forces.
   New escalations always store a non-null flag (`escalation-engine.service.ts:470` via `defaultRequiresIndependentReview`, the only `reviewEscalation.create`), so `legacy_escalation` arises only from rows created before the column existed.
3. `roundSecond` = `secondReviewForRound` (`second-review.service.ts:246-258`): round settled by a request for information → not required; else live; else **pinned**: a FIRST decision logged `second_required` with a sticky cause (`STICKY_SECOND_REVIEW_CAUSES` = workflow_escalated, independent_review_requested, integrity_escalation, legacy_escalation, legacy_escalated_status, workspace_policy, open_escalation, unresolved_adjudication; or no cause recorded) keeps the round waiting even after the cause is gone (`review-decision-state.ts:332-356`, `pinnedCauseFromRoundEvents` 169-188). Legal hold / redaction are NOT sticky.
4. The decision authority uses the same derivation at write time (`review-decision.service.ts:536-551`), records the cause on the DECISION_LOGGED event (`845-861`), and only the CURRENT ASSIGNEE may record FIRST/SECOND (`571-596`). The only release for an unexplained pinned round is the cron-secret operator job (`routes.ts:2555-2579`, `second-review-reevaluation.service.ts:25-31`: only rounds with NO recorded cause and no forcing escalation at decision time). Rounds pinned with an explicit sticky cause have no product release other than a second reviewer.

**"Nobody else is eligible to confirm it yet"** is therefore driven by `secondReview.eligibleReviewerCount === 0` (decisions GET), and the pending variant "Nobody else is eligible yet — invite…" by `eligibleReviewerCount===0 || staffing==="no_eligible_second_reviewer"` (`DecisionLineagePanel.tsx:566,658-660`), suppressed when the HandoffBanner already shows (`handoffShown`, `page.tsx:879-881`).

**Defect candidates (independence)**
- **CBC — over-count before assignment.** For an unassigned `first_required` round, the exclusion is `null` (`routes.ts:3367`), so the person who will make the first decision is counted as an eligible confirmer. In a one-member workspace an unassigned review needing a second review reads "1 reviewer is eligible to confirm it" (`copy.ts:119-122`) — false.
- **CBC — implicit independence triggers.** `active_legal_hold` and `redaction_required` force a second decision automatically (`second-review.service.ts:120-121`), with no explicit request. In a one-member workspace this blocks completion (FIRST stays pending; Archive refused `engine:956-957`; first reviewer cannot request info `engine:885`). Whether these are "legitimate explicit rules" under the product contract is a product decision (SUS); the code makes them mandatory and the UI only says "invite a member".
- **CBC — legacy rule still forces broadly and the UI copy is date-stamped.** Any pre-change escalation (flag NULL) raised by a person, of any reason including administrative ones, forces a second decision; the user sees "because an escalation raised before 27 Nov 2026 requires it" with no in-product way to reclassify it (only `ops:review-remediation-reconcile`, operator tooling). Sticky once a FIRST was recorded.
- **CBC — no withdraw path for a self-requested independent review in a one-member workspace.** `escalationMoveRefusal` refuses the assignee (`escalation-engine.service.ts:796-809`, `resolver_is_assignee`) and anyone who decided this round; no withdraw route exists (`routes.ts` has none). The only member is the assignee → the requirement can never be lifted and the FIRST decision can never be finalized; Archive is refused while `second_required`.
- **CBC — finished reviews can read "waiting for an independent reviewer".** `loadCurrentRoundDecisionState` lets a NOW-live requirement override a resolved round (`review-decision.service.ts:1289`) and `requiresSecondReview` ignores terminal status. An APPROVED single-reviewer round whose evidence later gets a legal hold / redaction flag / forcing escalation derives `second_required` (`review-decision-state.ts:48-50`): the panel shows "Second review required" and, for the first reviewer, "First review recorded — waiting for an independent reviewer" (`DecisionLineagePanel.tsx:546-547,655`), the "Decision: Approved" line disappears (only rendered for `resolved`, `569-570`), HandoffBanner shows waiting/no-eligible, and Archive is refused with `second_review_pending` (`engine:956-957`). Stale/incorrect state on a closed record.
- **SUS — status not finalized when a non-sticky cause lifts.** FIRST recorded under legal hold → hold released → derivation becomes `resolved` but nothing rewrites `workflow.status` (it stays IN_REVIEW) until `reconcileWorkflowProjection` runs via the cron `/v1/reviewer-ops/reconcile`. Confirm whether the reconcile sweep covers this and how the page renders "In review" + "Review resolved".
- **CBC — adjudication staffing dead end not explained.** `computeReviewHandoff` returns `staffing:"no_eligible_adjudicator"` (`review-handoff.service.ts:200-207`) but `HandoffBanner` renders only for `requirement==="second_review"` (`HandoffBanner.tsx:72`) and nothing in apps/web consumes `no_eligible_adjudicator`. A two-member workspace whose two reviewers disagree (one is the OWNER) has no eligible adjudicator; the panel only says "Only a workspace owner or admin who made neither decision can adjudicate (your role: …)" with no "nobody can" / how-to-resolve.

### 3.5 Conflicts / adjudication
`conflict` = state conflict_detected|adjudication_required (`DecisionLineagePanel.tsx:523`). Authority: `use_adjudication` for non-door verdicts, OWNER/ADMIN, independence from both reviewers, adjudication-only kinds (`review-decision.service.ts:598-648`); UPHOLD_* checked against coding policy (`675-701`). UNRESOLVED → next submission opens a new round requiring a second review (`408-429`, sticky `unresolved_adjudication`). UI copy matches. Defect: see adjudicator staffing above.

### 3.6 Request information / continuation
REQUEST_INFO records no decision row (`review-decision.service.ts:361-363`, `recordInformationRequest`); after a FIRST it supersedes it and carries the cause (`1013-1016`). The UI states this before submit (`inspector-model.ts:399-415`) and lists requests separately (`DecisionLineagePanel.tsx:776-820`). OK.

### 3.7 Decision lineage panel
Rounds from `routes.ts:3301-3329`; current-round `decisions` only; external feedback advisory. OK. Note `governing.secondReviewRequired` uses the FIRST event's recorded state (truthful).

---

## 4. Coding schema card + Coding panel

### 4.1 Coding schema card (`apps/web/app/(app)/reviewer-ops/components/CodingSchemaBindingPanel.tsx`)

| Control | file:line | Enabled when | Handler / API | Server | Feedback | Defects |
|---|---|---|---|---|---|---|
| Choose / Change coding schema | `289-303` | caps include `review.assign` (from `fetchReviewerWorkspace`) and binding loaded | toggle form; loads `GET /v1/coding/schemas?status=PUBLISHED` | — | reasons as help text | **CBC**: not gated on review state; server `bindSchemaToWorkflow` has no open/terminal check (`services/api/src/services/reviewer-workspace/coding-schema.service.ts:277-337`, route `rw-routes.ts:766-792`) → an APPROVED/ARCHIVED review can be rebound; its stored values then display as "Values from a previously bound schema (not current)" (`ReviewCodingSection.tsx:275-296`). |
| Published schema listbox | `334-348` | choices loaded | `setSelected` | — | — | OK |
| Bind schema | `352-369` | selected ≠ current | `confirm(...)` then `POST /v1/reviewer/work/:id/bind-schema` then re-read binding | `rw-routes.ts:766-792`: plan REVIEW_TASKS_AND_QUEUES + `review.assign` + reach; schema must be PUBLISHED; row lock (`coding-schema.service.ts:297-310`) | success only after reread matches (`245-259`) then `onBound()` | **CBC (wording)**: confirm says "values already coded are kept" (`217`). They are kept in storage but become non-current: excluded from the current values, coverage and the decision coding snapshot (`ReviewCodingSection.tsx:20-22`, server partition `readCodingValuesWithRevisions`). Required fields of the new schema become unfulfilled. The dialog does not say so. |
| Cancel | `370-372` | — | close | — | — | OK |

Binding panel has no `refreshKey`, so a rebind in another tab is not reflected until reload (minor, SUS).

### 4.2 Coding panel (`apps/web/components/reviewer-workspace/CodingPanel.tsx`, host `ReviewCodingSection.tsx`)

Writes: `POST /v1/reviewer/work/:id/code` (value or `{clear:true}`), each with `expectedRevision` (`CodingPanel.tsx:518-531`); server `rw-routes.ts:862-913` → `writeCodingValue` with conflict `CODING_VALUE_CONFLICT` → 409 with `current`. Autosave on blur/choice; confidence debounced 400 ms (`1426,1464-1475`). One save lane per field (`392-404,513-614`). Statuses: Saving… / Saved / Not saved — reason [Retry] / conflict [Reload][Keep mine] (`1001-1089`). Read-only when `writable.allowed===false` (`782,807-811`); paused fieldset during a decision (`821-829`).

| Field type | Widget | Clear / null vs false | Defects |
|---|---|---|---|
| TEXT | textarea, commit on blur (`1299-1336`) | emptied → `{clear:true}` | **CBC**: no `maxLength`/counter; server limit 2000 or `options.maxLength` (`coding-value.service.ts:829-837`). Overflow only surfaces after blur as "Not saved — A coding value is not valid for its field." (`packages/shared/src/reviewer-workspace.ts:368`). |
| NUMERIC | number input, blur/Enter (`1338-1390`) | empty → clear; non-finite → local "Enter a number." | **CBC**: `options.min/max` enforced server-side (`coding-value.service.ts:839-850`) but not set on the input; same generic failure text. |
| BOOLEAN | Not set / Yes / No radios (`1392-1424`) | "Not set" → clear (never `false`); `false` stored as `{boolean:false}` | OK — null vs false distinct; formatter shows "No" vs "Not set" (`1655`). |
| CONFIDENCE_SCORE | range + number (`1428-1543`) | Clear button only when set | **CBC — invented default position**: with no stored value the slider is rendered at the midpoint, `value={draft ?? Math.round((min+max)/2)}` (`1502`), i.e. the thumb sits at 50 while the text says "Not set" (opacity 0.55). A keyboard arrow from the unset state therefore starts from 50 (51/49), and a click on the resting thumb records 50 (`1505-1508`). Screen readers get `aria-valuetext="Not set"` but the native valuenow is 50. |
| REVIEWER_VERDICT / RISK_LEVEL | listbox (`1190-1209`) | "Not set" → clear | **CBC (wording)**: option labels are raw enum values (`label: x`, `1195,1205`), e.g. "NEEDS_INFO"; read-only formatter also prints raw values (`1658-1661`). |
| ESCALATION_LEVEL / SINGLE_SELECT | listbox | clear | OK |
| MULTI_SELECT | toggle chips (`1586-1635`) | empty → clear (canClear true on this page) | OK |

Other coding checks:
- Retry / conflict / timeout: Retry sends current draft (`617-626`); conflict keeps draft, Reload re-reads, Keep mine re-bases (`1028-1063`); a lost answer that committed is recognised (`536-540`). Decision flush timeout 20 s holds the decision. OK.
- Unsaved-navigation guard: `beforeunload` + `CODING_UNSAVED_EVENT` + `hasUnsavedCoding()` (`749-773`); page guards Back, Previous/Next only. **CBC**: Open evidence (header + preview card), escalation summary, Members & access, "Open Challenged decisions" links are not guarded (see §1, §5).
- `writable` (`rw-routes.ts:836-857`) omits the plan check the write door applies (`rw-routes.ts:868` `refuseWithoutReviewCapability(..,"REVIEW_TASKS_AND_QUEUES")`) → fields can be editable while every save is refused with the plan message. **CBC** (UI≠server), low impact if the plan always includes it.
- `fetchSchema` resolving `null` (`reviewer-api.ts:64-72`) yields a "ready" panel with 0 fields and no error (`ReviewCodingSection.tsx:160`). Minor, CBC.
- Duplicate "Coding" heading: section head (`ReviewCodingSection.tsx:250-252`) and panel header (`CodingPanel.tsx:801-805`). Cosmetic.
- "recorded on closure": no such wording anywhere in `apps/web` (grep, excluding tests). Not present.

---

## 5. Escalation, request-independent-review, escalation lifecycle

| Control | file:line | Handler / API | Server | Feedback | Defects |
|---|---|---|---|---|---|
| Escalate dialog: reason, severity, summary (≤400), "Also require an independent second decision", note | `_c/InspectorDialogs.tsx:330-521` | `postEscalate` → `POST /v1/reviewer-ops/escalations` (`page.tsx:665-695`) | `routes.ts:1824-1885`: REVIEW_ESCALATION plan, reviewer-capable, reach; `createEscalation` (`escalation-engine.service.ts:387-520`) | "Escalation raised." | **CBC — success hides a no-op / dropped independence**: the engine dedups a non-terminal escalation with the same per-day fingerprint (workflow+reason+day, `escalation-engine.service.ts:393-421`) and returns the EXISTING row with `created:false`; the route forwards `created` (`routes.ts:1879-1884`, comment: "the client says so instead of 'Escalation raised.'") but `postEscalate` ignores it and always says "Escalation raised." (`page.tsx:684-686`). If the second raise checked "require an independent second decision", the stored row keeps `requires_independent_review=false` — the stated effect silently does not happen. |
| — staffing note | `InspectorDialogs.tsx:306-328,508-512` | reads `independentReviewerCount` from decisions GET | `routes.ts:3363-3369` | "nobody else…" | inherits the unassigned over-count (§3.4). |
| — partial commit | `escalation-engine.service.ts:436-475` (create in `withinWrite`) vs `502-519` (workflow counters update outside it) | — | — | — | **SUS**: escalation row and workflow `escalationLevel/escalationReason` are written in separate statements; a failure between them leaves an escalation without the workflow counters/pointer. Confirm `withinWrite` scope. |
| Request independent review dialog (note required ≤400) | `InspectorDialogs.tsx:534-635` | `POST .../request-independent-review` (`page.tsx:701-721`) | `routes.ts:1896-1958`: refuses when already required or not `first_required`; creates escalation `INDEPENDENT_REVIEW_REQUESTED`, flag true, routed to admins | success copy; refusal "Not recorded: …" + reload | **CBC**: no withdraw anywhere; lift only via resolve/suppress by an OWNER/ADMIN who is neither assignee nor a decider (`escalation-engine.service.ts:796-809`). In a one-member workspace this is irreversible (see §3.4). The dialog's staffing note warns only if the count is 0 — and the count over-counts for unassigned reviews. |
| Acknowledge / resolve / suppress / reassign escalation | not on this page — only the header link to Monitoring (`page.tsx:887-889`) | — | `routes.ts:1964-2125` (resolve/suppress precheck independence before step-up) | — | Effect on eligibility: resolving a forcing escalation BEFORE a FIRST lifts the live requirement; AFTER a FIRST the round stays pinned (sticky) — resolving never finalizes the first verdict (`second-review.service.ts:144-151`). The page does not explain this anywhere near the escalation link. |

---

## 6. Reassign dialog (`InspectorDialogs.tsx:97-262`)
Loads `GET /v1/reviewer-ops/assignable-reviewers?limit=200` (`routes.ts:1239-1303`, needs `review.assign`); filters first reviewer (handoff) or current assignee; unplaced members listed disabled with "Collaboration Team" prerequisite (`224-248`). Placement uses the review rule (`workload.service.ts:439-453`, explicit policy only) — consistent with the server, so no implicit Collaboration-Team requirement on Team unless the workspace enabled it. Submit → `postReassign` (`page.tsx:643-662`); refusal stays in dialog (no reload — minor staleness). OK.

---

## 7. Reviewer notes card (`page.tsx:1379-1744`)

| Control | file:line | Server | Defects |
|---|---|---|---|
| Type listbox (7 types) | `1519-1532` | `ReviewerNoteTypeSchema` | OK |
| Note textarea (maxLength 4000, counter) | `1536-1564` | `CreateNoteBody body trim min1 max4000` (`routes.ts:2852-2856`) | OK |
| Add note | `1571-1581`, `submitNote` `1428-1474` | `routes.ts:3000-3106`: BASIC_RECORD_REVIEW + `requireReviewerCapable` + reach; comment + COMMENT_CREATED audit in one tx; TeamActivity best-effort | **CBC (UI≠server)**: compose form is rendered for every viewer; a member without review permission (GET only needs `"history"`, `routes.ts:2917`) gets 403 "Permission denied. Reviewer note creation requires workspace membership." (`1456-1459`) — wrong reason (they are a member) and a control shown that the server refuses. |
| Filter chips / Show all / Retry | `1586-1673` | — | OK |
| List + "N total" | `1494-1500`, `1674-1740` | GET `take = limit ?? 50`, `summary.total = items.length` (`routes.ts:2930-2946,2984`) | **CBC**: total is the page size, capped at 50 ("· 50 total" when there are more); older notes are unreachable (client never pages). Panel copy "Every note is recorded in the workspace activity feed" (`1505-1507`) is not guaranteed — the TeamActivity write is best-effort (`routes.ts:3071-3089`). |

Notes are per evidence, not per review (`routes.ts:2931-2934`); the copy says so (`1505`). OK.

---

## 8. Challenges (`apps/web/components/reviewer-experience/ChallengeDecision.tsx`)

| Aspect | Client | Server | Defects |
|---|---|---|---|
| Where/when shown | standard layout only, `mayChallenge = viewer && actions.challenge.allowed && challengeableDecisionIds.length>0` (`page.tsx:878,1188-1196`) | viewer rule: reviewer-capable && current-round decisions by others (`engine:991-995,1057-1063`) | **CBC (UI≠server)**: the file route requires plan REVIEW_TASKS_AND_QUEUES and capability `review.disagree` (`rw-routes.ts:949-950`); the viewer action checks neither → a role/plan without them is shown "Challenge…" and refused. **CBC**: not available in focus mode (focus branch `page.tsx:1093-1111` omits it, as well as notes, copilot, governance, collision warning). |
| Open / Cancel | `open()` re-reads decisions GET and filters to challengeable ids (`74-87`); Cancel keeps draft (`212-214`) | — | OK |
| Validation | decision required, rationale 1..600 (client `MAX`, `71-72,111-124`) | `FileDisagreementBody` 1..600 (`rw-routes.ts:539-542`), service re-checks (`reviewer-disagreement.service.ts:75-77`) | OK |
| Submit / failure / refresh | `fileDisagreement` (`reviewer-api.ts:234-257`); success → notice + `onFiled → reloadAll` | `fileDisagreement` service (`reviewer-disagreement.service.ts:68-120`) | **CBC**: no duplicate guard — the same user can file any number of FILED challenges against the same decision, and the decision stays in `challengeableDecisionIds` after filing (`engine:1057-1063` has no exclusion). No check that the decision is in the current round or the review is open (only `workflowOpenToCaller`). Success copy "An owner or admin who made neither decision resolves it" (`95`) vs server: any holder of `review.adjudicate` (SENIOR_REVIEWER/SUPERVISOR/REVIEW_ADMIN, `packages/shared/src/reviewer-workspace.ts:88-120`) other than challenger/original decider (`reviewer-disagreement.service.ts:177-194`) — wording SUS-inaccurate depending on role mapping. |
| Resolution + workflow transition | resolved elsewhere (Challenged decisions page) | `transitionDisagreement` (`reviewer-disagreement.service.ts:152-...`): CAS on state, supersede (reopen / advance round with carried cause) in the SAME transaction under the workflow row lock (`277-398`); supersede failure rolls back (`DISAGREEMENT_SUPERSEDE_FAILED`) | Atomic — no defect found. |

---

## 9. Evidence preview card, Reviewer Copilot card

| Control | file:line | Notes / defects |
|---|---|---|
| Evidence preview (MediaViewer) | `ReviewEvidencePreview.tsx:20-73` | one read `fetchEvidencePreview`; states loading/ready/unavailable. "Open evidence" link (`50-52`) **CBC unguarded** for unsaved coding. |
| Reviewer Copilot | `page.tsx:1199-1212` → `components/ai-copilot/ReviewerCopilotPanel.tsx` | `aiEnabled = copilots?.reviewer !== false` (`page.tsx:1202`) and `useCopilotAvailability` leaves `null` on load failure (`lib/ai/copilot-availability.ts:17-35`) → **CBC fail-open in UI**: when the AI-policy read fails or is still loading, the panel is offered; the server still decides the run. |

---

## 10. Page layout

`.review-inspector-columns { grid-template-columns: minmax(0,1.65fr) minmax(0,1fr); align-items: start; }` (`apps/web/components/reviewer-experience/review-surfaces.css:358-380`). Main column = the decision card ONLY (`page.tsx:1178`); side column = evidence preview + coding schema card + coding panel (`page.tsx:1179-1182`). Notes, challenge and copilot are rendered full-width BELOW the grid (`page.tsx:1186-1212`). **CBC**: whenever the side column (preview + schema + coding fields) is taller than the decision card — typical once a schema is bound or after a decision when the form collapses to a one-line banner — the wide left column is blank under the decision card down to the end of the side column; nothing flows into it (no spanning, no sticky). Below 1100 px it collapses to one column.

---

## 11. Summary of CONFIRMED-BY-CODE defect candidates (priority order)

1. One-member workspace dead ends: self-requested independence / legal hold / redaction / legacy escalation / workspace policy leave a FIRST decision pending forever; no withdraw, assignee cannot resolve, Archive refused, first reviewer cannot request info (`escalation-engine.service.ts:796-809`, `second-review.service.ts:109-123`, `reviewer-operations-engine.service.ts:885,956-957`).
2. Finished (approved) reviews re-derive `second_required` when a live trigger appears later (`review-decision.service.ts:1289`) → "waiting for an independent reviewer" on a closed review, final-decision line hidden, Archive blocked.
3. Escalate dedup reported as "Escalation raised." and independence flag silently dropped (`page.tsx:684-686`, `escalation-engine.service.ts:402-421`).
4. Eligible-confirmer over-count for unassigned reviews (`routes.ts:3367`).
5. Next-step guidance "reassign it" with nobody to reassign to (`inspector-model.ts:142-143`).
6. No adjudicator staffing message (`HandoffBanner.tsx:72`; `no_eligible_adjudicator` unused).
7. Legacy-rule copy "an escalation raised before 27 Nov 2026 requires it" with no product remedy (`review-decision-copy.ts:35`).
8. Confidence slider thumb at 50 while "Not set" (`CodingPanel.tsx:1502`).
9. Unsaved-coding guard bypassed by Open evidence / escalation / Members / Challenged-decisions links (`page.tsx:978`).
10. Schema rebind allowed on finished reviews; confirm copy "values already coded are kept" misleading (`coding-schema.service.ts:277-337`, `CodingSchemaBindingPanel.tsx:217`).
11. Challenge: viewer action ignores `review.disagree`/plan; duplicates allowed; absent in focus mode (`engine:991-995`, `rw-routes.ts:949-950`, `reviewer-disagreement.service.ts:78-100`).
12. Notes: compose shown to non-reviewers with wrong 403 text; total capped at 50 (`page.tsx:1456-1459`, `routes.ts:2930,2984`).
13. Previous/Next limited to first 100 queue rows; wrong "end of view" (`page.tsx:514-522`).
14. TEXT/NUMERIC limits only server-side, generic failure text; raw enum labels in verdict/risk options (`CodingPanel.tsx:1195,1205,1324-1334`).
15. Coding `writable` ignores plan gate (`rw-routes.ts:836-857` vs `868`).
16. Copilot offered when the AI-policy read fails (`page.tsx:1202`).
17. Two-column layout leaves an empty main column (`review-surfaces.css:358-364`, `page.tsx:1177-1183`).
