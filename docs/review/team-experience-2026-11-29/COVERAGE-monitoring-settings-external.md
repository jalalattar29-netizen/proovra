# Team Review — Monitoring / Review settings / External review / Challenged decisions / Evidence-request queue / Evidence Detail links

Source-only audit of `D:\pw\tx` at HEAD `88533611e`. No servers run, no files edited. Paths below are relative to `D:\pw\tx`.
Web = `apps/web`, API = `services/api/src`. "CBC" = CONFIRMED-BY-CODE; "SUS" = SUSPECTED (with what would confirm).

Product contract used: Team is a tier on a **Personal** workspace; never gate Team features on ORGANIZATION kind; keep sign-in-risk and sensitive-action step-up; an unavailable setting must say why and the next step.

---

## 0. Entry gates (all pages in this slice)

| Layer | File:line | Rule |
|---|---|---|
| Route-group layout | `apps/web/app/(app)/review/layout.tsx:12`, `apps/web/app/(app)/reviewer-ops/layout.tsx` | re-export `EnterpriseSurfaceLayout` → `SurfaceGate` (tier table) |
| Tier table | `apps/web/lib/surface/tiers.ts:369-399` | `/review/settings` → `review.settings`; `/review/external` → `workspace.review_external` (externalReviewIncluded); `/review/disagreements` → `workspace.review_disagreements`; `/reviewer-ops` → `review.queue` (reviewerOperationsIncluded). Tier label "ENTERPRISE" but each row carries an `entitlementRouteId`, so the decision is plan-entitlement, not workspace kind. |
| Registry | `apps/web/lib/navigation/routeRegistry.ts:1740` (`review.sla`: SLA_VIEW + reviewerOperationsIncluded, PERSONAL_OR_ORG), `:1070` (`review.escalations`: ESCALATIONS_VIEW), `:2538` (`workspace.review_qc`), `:2556` (`workspace.review_disagreements`: REVIEWER_OPS_VIEW + reviewQueuesIncluded), `:2574` (`workspace.review_metrics`: REVIEWER_OPS_VIEW + REVIEW_ASSIGN), `:2623` (`review.settings`: REVIEWER_OPS_VIEW + reviewerOperationsIncluded), `:2645` (`workspace.review_external`: EVIDENCE_MANAGE + externalReviewIncluded) | All `requiredActiveSpace: "PERSONAL_OR_ORG"` — no ORGANIZATION-kind gate found in this slice. |
| Capability projection (API) | `services/api/src/services/platform-context/capability-registry.ts:259-266` | Personal workspace + `reviewerOperationsIncluded` → `REVIEWER_OPS_VIEW`, `SLA_VIEW`, `ESCALATIONS_VIEW` for **every** member role (VIEWER included); `REVIEWER_OPS_ACT`/`REVIEW_ESCALATE` only for writers; `REVIEW_ASSIGN` only admin. |

Workspace-id hooks used (Personal-mode behaviour): `useActiveSpaceId` (`lib/platform-context/useTenantModel.ts:86`, returns personal id), `useActiveWorkspaceId` (`useTeamWorkspaceGate.ts:138`, falls back to personalSpace.id), `useTeamId` (`useTeamWorkspaceGate.ts:73`, **null in personal mode**). No page in this slice still uses `useTeamId()` (grep: only `investigation/reviewers`, `organizations/[id]/admin/governance/external-reviewers`, `security-center/identity/access-reviews`, all outside scope). External review console was migrated (`review/external/page.tsx:345-350`, F-33 comment).

---

## 1. Monitoring (`/reviewer-ops/sla`)

Shell: `apps/web/app/(app)/reviewer-ops/sla/page.tsx:47-135`. Gate `PageRouteGate routeId="review.sla"` (:49). Sections offered via `MONITORING_SECTION_ROUTE` (`lib/reviewer-workspace/monitoring-sections.ts:34-40`): deadlines/workload → `review.sla`, escalations → `review.escalations`, quality → `workspace.review_qc`, metrics → `workspace.review_metrics`. `teamId = useActiveSpaceId()` (:64); `!teamId` → "Loading workspace…" (:115-118).

### 1.1 Deadlines — KPI cards ("Workspace pressure")

| Control | File:line | Visible when | Data / API | Server route + authz | Feedback |
|---|---|---|---|---|---|
| Unassigned / Due soon / Overdue / Assigned to me / Escalated reviews / Active escalations / Critical active escalations | `reviewer-ops/sla/_sections.tsx:226-253` | dashboard loaded | `GET /v1/reviewer-ops/dashboard?teamId=` (`_sections.tsx:161`) | `reviewer-ops.routes.ts:981-994` — `requireReviewerActor(..., "REVIEW_TASKS_AND_QUEUES")` (admission `evidence.read`, plan TEAM) | error + Retry (`:178-191`) |

Component/styling: local `Stat` (`_sections.tsx:693-722`) renders `className="app-metric-card"` with `data-app-metric-tone={metricTone}` where `metricTone = tone === "alert" ? "danger" : tone === "warn" ? "warning" : "neutral"` (:707) plus a word suffix " · needs attention"/" · watch" (:718). CSS tokens: `components/app-primitives/app-primitives.css:1371-1376`:
```
.app-metric-card[data-app-metric-tone="success"] { --app-metric-tone: var(--success-standard, #15803D); }
.app-metric-card[data-app-metric-tone="warning"] { --app-metric-tone: var(--orange-500, #D97706); }
.app-metric-card[data-app-metric-tone="danger"]  { --app-metric-tone: var(--error, #DC2626); }
.app-metric-card[data-app-metric-tone="info"]    ...  "accent" ... "neutral" { --app-metric-tone: var(--app-ink-secondary); }
```
Comparable cards already using the same semantic variants: `components/reviewer-experience/MultiStageReviewSummaryCard.tsx:152` (`data-app-metric-tone={METRIC_TONE[chip.tone]}`), `app/(app)/teams/[id]/page.tsx:1392,1415,1429` (`success`/`warning`/computed), `app/(app)/collaboration-teams/page.tsx:566-611` (`info`/`accent`/`success`), `components/reports-experience/ReportsIndex.tsx:709`, `components/cases-experience/simple-case-detail/SimpleCaseDetail.tsx:975`, `app/(app)/intake-links/_components/KpiGrid.tsx`. Notifications uses its own `data-ops-metric-tone` = `all|unread|critical|high|warning|info` (`components/notifications/notifications.css:851-856`).

**Deadlines cards DO use the canonical semantic tones (CBC).** Minor: "Unassigned reviews" is always `tone=""` (:229) even when >0 — design choice, no defect asserted.

### 1.2 Deadlines — "By stage" table

`_sections.tsx:256-304`:
```
<thead><tr><th>Stage</th><th>Reviews</th></tr></thead>
...
<td>{count}</td>
...
<th scope="rowgroup" colSpan={2}>Open reviews</th>
```
CSS: `.app-table thead th { text-align: left; ... }` (`app-primitives.css:726-739`), `.app-table tbody td { padding...; vertical-align: middle; }` (:740-745) — **no `text-align` and no `tabular-nums` for cells**; `font-variant-numeric: tabular-nums` exists only on `.app-metric-card__value` (:1302-1308). Grep over all `*.css` for `tbody th`, `th[scope`, `.app-table th` → **no match**.

DEFECTS
- **M-T1 (CBC, layout)** — the in-body group headings `<th scope="rowgroup" colSpan={2}>` ("Open reviews", "Finished reviews", `_sections.tsx:285,293`) match no stylesheet rule, so they render with UA defaults (bold, `text-align: center`, no padding/background/uppercase) while column headers are left-aligned, uppercase, padded 11px 16px. Header/cell misalignment within one table.
- **M-T2 (CBC, alignment)** — numeric "Reviews" column (`<td>{count}</td>`, :278) is left-aligned and proportional-figure; repo precedent for numeric columns is right-aligned (`app/(app)/review/schemas/_section.tsx:328` `<th scope="col" style={{ textAlign: "right" }}>Fields</th>` and :355 for the cell). Same applies to every Monitoring table below.
- **M-T3 (CBC, minor)** — empty group: when `open` or `closed` is empty the group renders only its heading row, no "None" row (`:283-297`; `splitStageCounts` in `components/reviewer-experience/monitoringDisplay.ts:32-45` can return empty arrays).
- `<th>` in thead lack `scope="col"` (a11y nit).

### 1.3 Deadlines — Reminders

`_sections.tsx:197-210, 308-332`. `GET /v1/reviewer-ops/reminders` (`reviewer-ops.routes.ts:1522-1535`, REVIEW_TASKS_AND_QUEUES; non-assigners see own only).
- **M-R1 (CBC, success hiding failure)** — `.catch(() => { if (!cancelled) setReminders(null); })` (:204-206) and the section renders only when `reminders && reminders.length > 0` (:308): a failed read is indistinguishable from "no reminders"; no error, no retry.

### 1.4 Workload

`_sections.tsx:362-534`. Reviewer workload table (:413-438: Active/Due soon/Overdue/Escalated/Capacity), Assignment suggestions (:443-461), Reviewer performance table with range listbox (:468-531; `GET /v1/reviewer-ops/analytics/reviewers`, route `reviewer-ops.routes.ts:2398-2421`, REVIEW_TASKS_AND_QUEUES).
- M-T2 applies: all count columns `<td>{w.activeReviewCount}</td>` etc. left-aligned, no tabular figures; 10-column performance table mixes numbers and text ("No completed reviews in range", `complianceLabel` in `monitoringDisplay.ts:54-57`) in numeric columns, which makes column width jump.
- Performance range filter: `setRangeDays` → refetch (:370-388). Failure shown with Retry (:484-490). OK.

### 1.5 Metrics (`?section=metrics`)

`MetricsSection` (`app/(app)/review/metrics/_section.tsx:76-232`) + `EscalationAnalyticsPanel` (`reviewer-ops/sla/_sections.tsx:537-629`).
API: `fetchReviewerMetrics(teamId)` → `GET /v1/reviewer/metrics` (needs `review.assign`, per registry comment `routeRegistry.ts:2580-2582`); analytics `GET /v1/reviewer-ops/analytics/escalations` (`reviewer-ops.routes.ts:2377-2395`).

KPI card component (CBC):
```
function MetricCard({ label, value }) {
  return (
    <section className="app-panel" data-reviewer-metric-card={label}>
      <div className="app-panel__body">
        <div className="app-field-help" style={{ margin: 0 }}>{label}</div>
        <div className="app-table__primary" style={{ fontSize: 22, marginTop: 4 }}>{value}</div>
```
(`review/metrics/_section.tsx:234-251`), grid is inline style (:198-205), not `.review-metric-grid`.

DEFECTS
- **M-K1 (CBC, design-system drift)** — Metrics cards are plain `app-panel` boxes with a table-cell class (`app-table__primary`) for the figure; they do not use `.app-metric-card` / `data-app-metric-tone`, which the sibling Deadlines cards on the same page use (`_sections.tsx:709-711`). "Escalation rate", "Disagreement rate", "QC failure rate" have no warning/danger tone at any value. Two different KPI card visuals on one Monitoring page.
- Escalation analytics cards (:588-593) use `Stat` with `tone=""` always — neutral-only (consistent styling, no thresholds).
- Hotspots table (:601-622) — M-T2 applies (Active/Resolved/Mean columns left-aligned).
- `MetricsSection` sets `state=ERROR` when `!teamId` inside `load` (:85-88) but the component returns "Select a workspace" first (:123-130) — harmless.
- Copy (:184-186) "The cards stay visible below so this reads as a true zero state, not a hidden or broken metric fetch" is developer-facing text shown to users (CBC, copy).

### 1.6 Escalations (`?section=escalations`)

`app/(app)/reviewer-ops/escalations/_section.tsx:198-537`. Filters: Status (`ESCALATION_STATUS_FILTERS`, default ACTIVE) and Severity (:334-347) → refetch with generation guard (:227-254). Refresh button (:323-331). List `GET /v1/reviewer-ops/escalations` (`reviewer-ops.routes.ts:1730-1817`, admission `evidence.read`, plan REVIEW_ESCALATION, limit 100).

Row actions (`EscalationMoveButton`, :540-581) follow `viewerActions` via `moveState` (:141-157): hidden when not applicable, disabled-with-reason when refused. **There is no "withdraw" escalation action** anywhere in UI or API (grep).

UI visibility vs server permission:

| Action | UI open when (`viewerActions`, `reviewer-ops.routes.ts:1805-1813`) | Server mutation checks | Match? |
|---|---|---|---|
| Acknowledge | `status === OPEN` only (`move(e.status !== "OPEN" ? "already_acknowledged" : null)`) | `:1965-1985` `requireReviewerActor(REVIEW_ESCALATION)` + **`requireReviewerCapable`** (:1972, `evidence_request.review`) | **No** — capability not projected |
| Reassign | `mayAssign` (`review.assign`) | `:1988-2015` `requireReviewerCapable` (:2000) + `requireReviewAssigner` (:2001) | Yes for built-in roles (review.assign ⊂ reviewer-capable) |
| Resolve | active ∧ `escalationMoveRefusal(...)` null | `:2018-2068` `requireReviewerCapable` (:2030) + `precheckEscalationMove` + `enforceReviewActionGate("escalationResolve")` (step-up) | **No** — capability not projected |
| Suppress | role OWNER/ADMIN ∧ independence | `:2071-2129` `requireReviewerCapable` (:2083) + `requireReviewerBulkCapable` (:2087: OWNER/ADMIN ∧ `review.escalate`) + precheck + step-up | Yes for built-in roles |

- **E-1 (CBC, UI ≠ server)** — `viewerActions` never folds in `ctx.isReviewerCapable`, but acknowledge/resolve require it. A VIEWER in a Team Personal workspace gets `SLA_VIEW`/`ESCALATIONS_VIEW` (`capability-registry.ts:259-260`, no writer check) so opens Monitoring → Escalations, sees **enabled** Acknowledge and Resolve (resolve: `escalationMoveRefusal` returns null for non-independence escalations, `escalation-engine.service.ts:803`), clicks, and gets `403 REVIEW_PERMISSION_DENIED reason: reviewer_required` (`reviewer-ops.routes.ts:389-403`). The refusal goes to the generic `toSafeUserError` text because `escalationRefusal` reads `details.reason`, while this error carries `error.reason` (`_section.tsx:168-172`). Resolve additionally may open the reason modal and step-up first? — No: the capability refusal (:2030) precedes the step-up gate, so the modal text is kept and an error is shown.
- **E-2 (CBC, dead end)** — Reassign asks the operator to type a raw user id: `ReviewerReasonModal.tsx:90` "Enter the new assignee's user id." and `_section.tsx:519-521` `newAssigneeUserId: reason`. The product never shows user ids (T-085 masks to names), so the control is practically unusable; header comment admits "a picker is a follow-up" (`_section.tsx:39-40`).
- **E-3 (CBC, misleading message)** — deep link `?escalationId=` loads `status=ALL&limit=100` (:211-213, :234) and if the id is not in the first 100 rows says "It may belong to another workspace or no longer be visible to you" (:313-361). In a workspace with >100 escalations a valid escalation is reported as foreign.
- **E-4 (CBC, minor feedback)** — success of acknowledge/reassign/resolve/suppress shows no confirmation: `act` calls `load()` and returns true (:291-292); only the row changing state signals success.
- Step-up for resolve/suppress uses the shared `useStepUpAction` + `StepUpModal` (:269-305, :534) — matches `enforceReviewActionGate` (`review-action-gate.ts:64-98`). OK.

### 1.7 Quality (`?section=quality`)
`page.tsx:142-171`: `QcSection` (useActiveSpaceId, `review/qc/_section.tsx:123`) + `QcSamplingPanel` (useActiveWorkspaceId, `components/ai-copilot/QcSamplingPanel.tsx:92`) + link to Challenged decisions. Not deep-audited (outside the SLA/Metrics focus); no Personal-mode null hook found.

---

## 2. Review settings (`/review/settings`)

Page: `app/(app)/review/settings/page.tsx:58-126`. Gate `review.settings` (:60). Sections: policy (`review.settings`), criteria (`workspace.reviewer_criteria`), schemas (`workspace.coding_schemas`) offered via resolver (:75).

### 2.1 Who may edit — trace for a Team owner on a Personal workspace

| Step | File:line | Result for Personal-workspace OWNER on Team |
|---|---|---|
| Plan eligibility (client) | registry `review.settings` (`routeRegistry.ts:2623-2637`): REVIEWER_OPS_VIEW + `reviewerOperationsIncluded`, PERSONAL_OR_ORG | passes (capability-registry `:259-260`) |
| Role (client) | `page.tsx:73-74` `role = actorRoleIn(envelope, teamId)`; `canEdit = role !== null && roleHasPermission(role, "governance.policy.manage")` | `roleInWorkspace` returns `"OWNER"` for `contextOptions.personalSpace` (`lib/platform-context/actorRole.ts:35`), or upper-cases `activeSpace.roleLabel` "Owner" (:60-63); OWNER holds every permission (`packages/shared/src/permissions.ts` `OWNER: PERMISSIONS.filter(...)`) → canEdit true |
| Loading | `page.tsx:110-114` "Loading workspace…" while `!teamId`; panel "Loading the review SLA policy…" until GET returns (`ReviewerSlaPolicyPanel.tsx:287-311`); failed GET → error + Retry | OK |
| Read API | `GET /v1/reviewer-ops/sla-policy` (`reviewer-ops.routes.ts:2428-2444`) `requireReviewerActor(REVIEW_TASKS_AND_QUEUES)` → `{policy, flags, version, teamId}` | OK |
| MFA enrolment (client) | `ReviewerSlaPolicyPanel.tsx:202-218` `GET /v1/identity/mfa/factors` → `hasMfa`; `needsFactor = canEdit && hasFactor === false` | `hasMfa` = any ACTIVE factor of TOTP/PASSKEY/SMS/WHATSAPP (`services/security/mfa.service.ts:667-709`) |
| Disabled state | Save `disabled={busy || needsFactor}` (:593) with `title`/`aria-describedby` + warning banner + "Set up two-factor" link (`stepUpEnrollmentHref` → `/settings?returnTo=…#security`, `StepUpModal.tsx:148-150`) (:342-350); step-up checkboxes `disabled={needsFactor && !value}` (:439) with reason | explained + next step — compliant |
| Write authz (server) | `POST /v1/reviewer-ops/sla-policy` (:2446-2539): body zod (:2450-2475) → `requireReviewerActor(REVIEW_TASKS_AND_QUEUES)` → `contextHasCapability(ctx.authorized, "governance.policy.manage")` (:2482-2486) → `requireStepUpForSensitiveAction(purpose "GOVERNANCE_POLICY_UPDATE", reason "save_policy_requires_mfa")` (:2488-2498) | OWNER passes; step-up always |
| Persistence | `updateWorkspaceGovernancePolicyWithVersion({teamId, patch, expectedVersion, audit})` (:2514-2526) → `workspace_governance_policies` row (read back by `loadWorkspaceReviewerOpsFlags`, `services/reviewer-ops/sla-policy.service.ts:85-115`) with optimistic version (409 → "Reload" path, panel :262-272) | OK |
| ORG gate? | none in client or server path | compliant with contract |

Conclusion: a Team owner on a Personal workspace **can** edit and save every policy field, provided they hold an active second factor; without one, Save and turning a step-up rule ON are disabled with an explanation and an enrolment link (consistent with the server, which always challenges). Client `canEdit` is role-only (`roleHasPermission`), while the server also honours capability grants/delegated scopes (`middleware/authorize.ts:866-892`) → a MEMBER holding a `governance.policy.manage` grant is shown read-only though the server would accept (SUS, low; confirm by checking whether such grants can be issued in Personal workspaces).

### 2.2 Settings inventory and enforcement

| Setting | UI file:line | Saved as | Enforced at | Status |
|---|---|---|---|---|
| Assignment / First review / Completion / Escalation / Due-soon hours | `ReviewerSlaPolicyPanel.tsx:117-123, 367-405` | `slaOverridesToPolicyPatch` → `defaultAssignmentDueHours` … (`sla-policy.service.ts:51-64`) | `resolveEffectiveSlaPolicy` (SLA engine) | see S-1, S-2 |
| Ask second factor to approve | `:130-135, 419-461` | `requireStepUpForApprove` | `enforceReviewActionGate` (`review-action-gate.ts:84-97`) via `REVIEW_GATE_TABLE.approve` (`packages/shared/src/review-step-up-policy.ts:55`); callers `reviewer-ops.routes.ts:1657, 3505`, `review-operations.routes.ts:420` | enforced |
| …reject, close, reopen, archive | same | `requireStepUpForReject` | gate rows `reject`/`archive` (:56-57); callers `reviewer-ops.routes.ts:1704, 2245`, `review-operations.routes.ts:420` | enforced |
| …resolve or suppress an escalation | same | `requireStepUpForEscalationResolve` | `reviewer-ops.routes.ts:2045, 2102` | enforced |
| …bulk actions | same | `requireStepUpForBulk` | `enforceReviewBulkDoorGate` (`review-operations.routes.ts:515`, `reviewer-ops.routes.ts:2167`, `reviewer-workspace.routes.ts:266`) | enforced |
| Independent second decision | `:84-89, 483-533` | `reviewRequiresIndependentApproval` | `services/evidence-review/second-review.service.ts:82,122`; `review-outcome.service.ts:322`; reconcile `:223,263` | enforced |
| Reviewers must be in a Collaboration Team | `:91-94` | `reviewRequiresTeamPlacement` | `services/assignment/placement-policy.ts:64-66` | enforced (not traced into every assign door) |
| Approve/reject requires complete coding | `:96-99` | `reviewRequiresCompleteCoding` (+`Since` set server-side :2506-2513) | `services/reviewer-workspace/coding-value.service.ts` (grep hit) | enforced (SUS on per-door coverage) |
| Reviewer inactivity reminder | `:535-577` | `reviewerInactivityHours` | `reviewer-operations-engine.service.ts:2103-2107` | enforced |

Help-text "what this checkbox governs" is generated from the same shared table the server gate reads (`reviewStepUpFlagGoverns`, `review-step-up-policy.ts:94-99`). Disagreement adjudication (`/v1/reviewer/disagreements/:id/transition`, `reviewer-workspace.routes.ts:970-1012`) calls **no** step-up gate; the governed-action label "Uphold a decision when adjudicating a disagreement" (`review-step-up-policy.ts:82`) refers to `/v1/reviewer-ops/workspace/:workflowId/decisions` (gate at `reviewer-ops.routes.ts:3505`, conflict adjudication), not the Challenged-decisions page. SUS: a user reading "Uphold a decision when adjudicating a disagreement" will expect Challenged-decisions resolutions to be covered; confirm intended mapping with product.

DEFECTS
- **S-1 (CBC, saved-but-not-persisted / stale UI)** — clearing an hour field cannot remove a stored workspace override. Panel copy: "Leave a field blank to keep the default" (:364). Blank sets `overrides[key] = undefined` (:385-387); `save` drops non-numbers (`for … if (typeof v === "number" && … v > 0) clean[k] = …`, :227-230) and sends `overrides: undefined` when nothing remains (:244); server patch only contains defined keys (`...(o.assignmentHours !== undefined ? {...} : {})`, `sla-policy.service.ts:58-62`). After Save the response's `sources.workspace` re-fills the field with the old override (:249-252) while the notice says "Review SLA policy saved." (:254). There is no path back to the template/env default.
- **S-2 (CBC, validation gap)** — hour inputs declare `max={720}` (:378) but `onChange` accepts any `n > 0` (:389-390) and `save` only floors; server schema caps at `REVIEWER_OPS_SLA_POLICY_HOURS_MAX = 720` (`packages/shared/src/reviewer-ops.ts:970`, schema :972-). A typed 1000 is sent and refused by zod (400) → generic "Could not save the review SLA policy." without naming the field (SUS on exact message text; depends on error-handler shape of ZodError).
- **S-3 (CBC, minor)** — Save is not disabled when nothing changed: `disabled={busy || needsFactor}` (:593) while Reset uses `!dirty` (:585). A clean Save forces a second-factor challenge and a versioned write/audit with no changed fields.
- No ORGANIZATION/Enterprise dependency, no unexplained disabled control found in the policy panel.

### 2.3 Reviewer criteria / Coding schemas sections
- Criteria panel `app/(app)/settings/reviewer-criteria/_panel.tsx:33-115`: `useActiveWorkspaceId()` (personal-safe); `canManage` from server projection (`res.canManage`, `manageBlockedBy`) with explanatory read-only note (:102-113). OK.
- Coding schemas `app/(app)/review/schemas/_section.tsx:55,127`: `useActiveSpaceId`; author gate from projected reviewer capabilities `review.schema.author`. Not deep-audited.

---

## 3. External review (`/review/external`) and portal

Console: `app/(app)/review/external/page.tsx:336-735`. Gate `workspace.review_external` (:338). `teamId = useActiveWorkspaceId()` (:350) — **Personal workspace returns personalSpace.id**, so the earlier "still loading" state is fixed in this page (comment :345-349).

| Control | File:line | Enabled when | API | Server authz (`external-portal.routes.ts`) | Feedback |
|---|---|---|---|---|---|
| List | :389-428 | — | `GET /v1/external-review/invitations` (no teamId; active-workspace header) | :523-576 `authorizeCurrentWorkspaceOrFail(permission "review.queue.read")`; projects `viewerCanIssue`, row `viewerCanRevoke`, `viewerCanRenew` | denied panel / error + Retry |
| Invite reviewer (opens form) | :545-561 | `caps.canBulkInvite` = `viewerCanIssue` (:153-176) | — | — | disabled title `EXTERNAL_REVIEW_MANAGE_EXPLANATION` |
| Issue (bulk form) | `BulkInvitePanel` :1724-2100; scope picker `components/external-review/ReviewScopePicker.tsx` (`blockedReason = "Your workspace is still loading."` only when `!teamId`, :303-304) | all of `submitBlockedReason` (:1885-1898) null | `POST /v1/external-review/invitations/bulk` via `stepUp.runStepUpAction` (:1792-1820) | :697-794 `review.assign` + `externalReviewManageAllowed` + entitlement `EXTERNAL_REVIEW` + step-up | per-row outcomes, banner after list reread (:704-719) |
| Bulk revoke | :563-583, :463-532 | `canBulkRevoke` ∧ selection | `POST …/invitations/bulk/revoke` | :795-826 `review.assign` + `externalReviewManageAllowed` | confirm dialog; per-row tally banner |
| Resend | drawer :1132-1153, :1253-1268 | `caps.canResend` (page-level aggregate) ∧ not revoked/expired | `POST …/:id/resend` | :890-930 `review.assign` + `externalReviewManageAllowed` | banner |
| Renew | :1157-1172, :1269-1278 | `row.viewerCanRenew === true` ∧ `teamId` | `renewExternalReviewGrant(teamId, …)` under step-up → `POST /v1/external-review/grants/:id/renew` (`external-review.routes.ts:441`) | renew gates (projected by `viewerRenewableGrantIds`) | confirm + banner |
| Revoke (row) | :1174-1200, :1279-1294 | row `viewerCanRevoke` (page overrides caps per row, :716-721) ∧ lifecycle | `POST …/:id/revoke` | :592-618 `review.assign` + `externalReviewManageAllowed` | confirm + banner |
| End sessions | :1103-1130, :1295-1306 | `caps.canEndSessions` | `POST …/:id/sessions/revoke` | :1468 `review.assign` + `externalReviewManageAllowed` | waits for activity + list reread before success (good) |
| Break-glass token reveal | :1318-1393, `BreakGlassReveal` :1609- | `canManage ∧ isOwner` (personal "Owner" counted, :165-167) | `POST …/:id/reveal-token` under step-up | :828-889 `review.sla.configure` (OWNER-only) + step-up | one-time display |

DEFECTS / notes
- **X-1 (CBC, UI ≠ server, low)** — Resend and End sessions use the page-wide `canManage = listCanIssue === true || rowAnswers.some(Boolean)` (:159-162, :170-174), not the row's answer; the comment block claims per-row semantics (:146-149). Practically equal for built-in roles (server predicate is the same `externalReviewManageAllowed`), so impact is limited to edge cases (e.g. a row hidden by reach). The drawer copy for a refused End sessions says "Only workspace administrators and supervisors…" (:1312-1313) while the server rule is OWNER/ADMIN — "supervisors" is not a Personal-workspace role (copy).
- **X-2 (CBC, minor feedback)** — Revoke success banner prints a grant-id fragment: `` `Revoked invitation ${row.grantId.slice(0, 8)}…` `` (:1191) instead of the reviewer's email used everywhere else.
- **X-3 (SUS, Personal-workspace on Evidence Detail)** — the record-level panel `ExternalReviewSubjectPanel` gets `teamId={(evidence as { teamId?: string | null }).teamId ?? workspace.reviewWorkflow?.teamId ?? null}` (`app/(app)/evidence/[id]/_tabs/EvidenceReviewTab.tsx:387-389`); `teamId === null` → `listState = "no_workspace"` → `otherWorkspace` → cannot issue (`components/external-review/ExternalReviewSubjectPanel.tsx:136-140, 287-293`). Confirm whether the evidence-detail projection always carries `teamId` for Personal-workspace evidence with no review workflow yet; if not, Pro/Team Personal owners cannot invite from the record.
- Portal routes (web): `app/portal/page.tsx` (paste-token entry), `app/portal/accept/[grantId]/page.tsx` (invitation landing, exchanges `?token=`, emailed-code step `PortalMfaCodeStep`), `app/portal/[token]/page.tsx` (dashboard, segment is a session marker via `portalPathFor`, `lib/external-portal/portal-client.ts:86-88`), `app/portal/[token]/work/[workflowId]/page.tsx` (work item). API: `/v1/portal/auth|logout|dashboard|activity`, `/v1/portal/work/:workflowId/{comments,decision,decisions,verification-package,view}`, `/v1/portal/sso/{start/:grantId,callback}` (`external-portal.routes.ts:985-1414`). Accept-page header still documents a "Sign in with SSO" choice (`accept/[grantId]/page.tsx:17-21`) that the rendered page no longer offers (only "Open with invitation link"); SSO-issued invitations are refused by the API (PRO-R1-03 comment at `review/external/page.tsx:1813-1815`). Stale comment only; the `?sso=ok|denied` return handling remains (dead path unless SSO grants exist). Not deep-audited beyond this.

---

## 4. Challenged decisions (`/review/disagreements`)

Page `app/(app)/review/disagreements/page.tsx:160-372`. Gate `workspace.review_disagreements` (REVIEWER_OPS_VIEW + reviewQueuesIncluded). `teamId = useActiveSpaceId()` (:169). Lists `GET /v1/reviewer/disagreements?teamId=&limit=100` (:198-201) → server `reviewer-workspace.routes.ts:~918-940` (`requireReviewerRole`: OWNER/ADMIN/MEMBER). Lifecycle tiles (:303-317, `LifecycleTile` plain, untoned). Transition `POST /v1/reviewer/disagreements/:id/transition` (`lib/reviewer-workspace/reviewer-api.ts:319-358`) → server `reviewer-workspace.routes.ts:970-1012`.

Server rule: `if (!requireCap(ctx, withdrawingOwn ? "review.disagree" : "review.adjudicate")) return denyNoPermission(reply);` (:988). `review.adjudicate` is held by SENIOR_REVIEWER/SUPERVISOR/REVIEW_ADMIN only (`packages/shared/src/reviewer-workspace.ts:85-125`); default mapping `MEMBER: "REVIEWER"` (`services/reviewer-workspace/reviewer-roles.ts:51-57`) → MEMBER lacks it.

UI rule: targets = plausible transitions where `row.viewerIndependent ?? !(challenger)` (`page.tsx:541-553`); server `viewerIndependent` = not challenger and not original decider (`reviewer-disagreement.service.ts:539`) — **no capability term**.

- **D-1 (CBC, UI ≠ server)** — a MEMBER (reviewer) who neither filed nor made the decision sees enabled "Second review" / "Supervisor review" / "Resolved …" buttons; on submit the server answers NOT_PERMITTED and the page shows `Not recorded: … ${RESOLVER_INDEPENDENCE_COPY}` (:263-265), i.e. "Only a workspace owner or admin who neither filed…" (:150-151) — the explanation arrives only after the reviewer has typed the verdict rationale. The list API could project the adjudicate capability the way it projects independence.
- **D-2 (CBC, minor)** — while the envelope loads `teamId` is null → "Select a workspace" empty state (:298-307) instead of a loading state (flash on first paint).
- Resolutions are not step-up gated on the server (no `enforceReviewActionGate` in :970-1012); see §2.2 note about the governed-action label.
- Withdraw: offered only to the challenger (:545-547) and the server keeps it to the challenger (`withdrawingOwn`, :986-988). Consistent.

---

## 5. Evidence requests awaiting review (`/evidence-requests`)

Reached from Review tools (`components/reviewer-experience/ReviewHubNav.tsx:91-95`, route `workspace.evidence_requests`, EVIDENCE_VIEW, no plan key). Page `app/(app)/evidence-requests/page.tsx:25-51` (`useActiveSpaceId`) → `EvidenceRequestReviewQueue` (`_components/EvidenceRequestReviewQueue.tsx:97-366`). API `GET /v1/review/queue?teamId&limit=100&statuses=RESPONSE_RECEIVED,UNDER_REVIEW,PARTIALLY_FULFILLED[&priority][&unassigned]` (:124-135) → `routes/evidence-requests.routes.ts:~1155-1195` (`requireMember(..., "evidence.read")`, supports `statuses`). Filters: Status (Awaiting review default / Any / each status), Priority, Unassigned only. Row action: "Review" link to `/evidence-requests/[id]`. Denials map to FORBIDDEN panels; errors with Retry; empty states distinguish filtered vs none.

- **R-1 (CBC, stale copy)** — panel help says "Requests sent to contributors, projected by the server for this workspace. Workflow reviews are the table below." (:205-208) but the page renders only this panel (`page.tsx:47`); there is no table below. "server-projected" (:351-352) is jargon.
- **R-2 (CBC, minor)** — `!teamId` (envelope still loading) renders an ERROR "Select a workspace before loading the evidence-request queue." (:113-118) rather than loading.
- Page header "Evidence requests" + panel title "Evidence requests awaiting review" duplicate (:40-44 / :202-204).

---

## 6. Evidence Detail → review paths

- Review tab rail link `?tab=review#workflow` (`app/(app)/evidence/[id]/_tabs/EvidenceRecordRail.tsx:122`).
- `EvidenceReviewActionsPanel` mounted when `canSeeBasicReview` (`EvidenceReviewTab.tsx:312-337`), `teamId={workspace.reviewWorkflow?.teamId ?? null}`; `reviewPageHref = canSeeReviewerOps && workflow.id ? /reviewer-ops/<id> : null` (:323-327). With the Review page available only CLAIM is offered and an "Open review" link is shown (`EvidenceReviewActionsPanel.tsx:323-333, 355-364`); decisions go through `/v1/review-operations/evidence/:id/decision` with step-up (`:231-246`) whose server gate is `review-operations.routes.ts:418-427` (`enforceReviewActionGate` with the verdict's gate). Claim needs an existing workflow (`review-operations.routes.ts:272-287`). Failures re-read the record and show typed refusal copy, including the Collaboration-Team placement path (:256-267, :366-381).
- Escalation rows and Challenged decisions link to `/reviewer-ops/<workflowId>` (`escalations/_section.tsx:401,411-417`; `disagreements/page.tsx:465`). Challenged decisions uses a plain `<a>` (full reload) where Escalations uses `Link` (minor).
- External review panel on the record: see X-3.

No CBC defects beyond X-3 (suspected) in this path.

---

## 7. CONFIRMED-BY-CODE summary

| ID | Severity (est.) | Where | One line |
|---|---|---|---|
| E-1 | Medium | `services/api/src/routes/reviewer-ops.routes.ts:1805-1813` vs `:1972, :2030` | viewerActions omit reviewer capability → VIEWER sees enabled Acknowledge/Resolve the server refuses (403 reviewer_required) |
| D-1 | Medium | `apps/web/app/(app)/review/disagreements/page.tsx:541-553` vs `services/api/src/routes/reviewer-workspace.routes.ts:988` | adjudication buttons offered to MEMBERs lacking `review.adjudicate`; refusal only after rationale typed |
| S-1 | Medium | `apps/web/components/reviewer-experience/ReviewerSlaPolicyPanel.tsx:227-244,364,385-387` + `services/api/src/services/reviewer-ops/sla-policy.service.ts:58-62` | blanking an SLA hour override never clears it; "saved" while value reappears |
| E-2 | Medium (UX dead end) | `apps/web/app/(app)/reviewer-ops/components/ReviewerReasonModal.tsx:90`, `escalations/_section.tsx:519-521` | escalation Reassign requires typing a raw user id |
| M-K1 | Low-Med (design) | `apps/web/app/(app)/review/metrics/_section.tsx:234-251` | Metrics KPI cards bypass `.app-metric-card` + semantic tones used by Deadlines cards on the same page |
| M-T1 | Low (layout) | `apps/web/app/(app)/reviewer-ops/sla/_sections.tsx:285,293` | rowgroup `<th>` unstyled → centered UA heading vs left-aligned column headers |
| M-T2 | Low (layout) | `_sections.tsx:278, 428-433, 516-524, 616-618`; CSS `app-primitives.css:726-745` | numeric columns left-aligned, no tabular figures (repo precedent right-aligns: `review/schemas/_section.tsx:328,355`) |
| M-R1 | Low | `_sections.tsx:204-206, 308` | reminders read failure hidden as "no reminders" |
| S-2 | Low | `ReviewerSlaPolicyPanel.tsx:378,389-390` vs `packages/shared/src/reviewer-ops.ts:970` | hours >720 accepted client-side, refused server-side with generic error |
| S-3 | Low | `ReviewerSlaPolicyPanel.tsx:593` | Save enabled with no changes → needless step-up + empty versioned write |
| E-3 | Low | `escalations/_section.tsx:211-213,234,313-361` | deep-linked escalation beyond first 100 reported as "another workspace" |
| E-4 | Low | `escalations/_section.tsx:291-292` | no success confirmation for escalation moves |
| X-1 | Low | `review/external/page.tsx:159-174` | Resend/End sessions use page-wide manage flag, not row answer; "supervisors" copy |
| X-2 | Low | `review/external/page.tsx:1191` | revoke banner shows grant-id fragment |
| R-1 | Low (copy) | `evidence-requests/_components/EvidenceRequestReviewQueue.tsx:207` | "Workflow reviews are the table below" — no table below |
| R-2 / D-2 | Low | `EvidenceRequestReviewQueue.tsx:113-118`; `disagreements/page.tsx:298-307` | envelope-loading shown as "Select a workspace"/error |
| M-T3 | Low | `_sections.tsx:283-297` | empty open/finished group shows heading only |

Not found (checked): any ORGANIZATION-kind gate in Monitoring / Review settings / External review / Challenged decisions; `useTeamId()` in any page of this slice; a Review-settings control disabled without a reason; a step-up flag saved but not enforced; an escalation "withdraw" action.

SUSPECTED (to confirm): X-3 (record-level External Review on Personal evidence with null `teamId`), role-only `canEdit` vs grant-aware server (§2.1), S-2 message text, governed-action label vs Challenged-decisions resolutions (§2.2), complete-coding / team-placement coverage on every decision/assign door.
