# Acceptance matrix (2026-12-01)

Bounded to the surfaces this change set touches. Results come from the implementation notes only.

- **IT** = API integration test (real routes, live PostgreSQL). **RT** = web render test (jsdom).
  **Unit** = pure or source-contract test.
- "not exercised" means no test or run in the notes covers that row. It is not a claim of failure.
- Browser coverage of these rows is in REGISTER.md section H (journeys J1–J6 and the earlier
  regression specs, on the isolated stack). Rows below cite the tests from the implementation notes.
- Roles: owner, admin, reviewer (workspace MEMBER), viewer. "Team" is the Team plan on a Personal
  Workspace. "single" = the owner is the only member; "multi" = at least one more member.
- Register ids (P-, C-, S-, AI-, E-, D-, K, X-) point to `REGISTER.md`.

## Inbox

| Route | Role | Lifecycle state | Capability | Expected action | Result | Repair / test |
|---|---|---|---|---|---|---|
| Inbox, Overdue / Due soon views | owner | deadline passed since the last sweep | queue read | review appears in Overdue; badge and count agree | IT pass | D-16, `team-review-d16-sla-read-time-membership` |
| Inbox, Overdue | owner | assigned after missing the assignment deadline | queue read | not in Overdue; count 0; badge healthy | IT pass | D-16 |
| Inbox, Overdue / Due soon | owner | paused | queue read | in neither view; no count | IT pass | D-16 |
| Inbox, Due soon | owner | unstamped row inside the policy window | queue read | Due soon everywhere, attention line included | IT pass | D-16 |
| Inbox, Overdue paging | owner | cursor row leaves the view between pages | queue read | nothing skipped | IT pass | D-16 / L-3 |
| Inbox, bulk bar | owner, Team | open reviews | bulk | bulk offered and admitted | IT pass | D-15, `team-review-d15-x3-gates` |
| Inbox, bulk bar | reviewer, Team multi | open reviews | bulk | bulk hidden; POST refused 403 `review_bulk_required`; rows unchanged | IT pass | D-15 |
| Inbox, bulk bar | owner, PRO | open reviews | bulk (plan lacks it) | hidden; POST refused; rows unchanged | IT pass | D-15 |
| Inbox, bulk flag parity | every role × plan × contract × kind | n/a | bulk | web flag equals server gate | Unit 52/52 | D-15, `team-review-d15-bulk-gate-parity` |
| Inbox | viewer | any | queue read | n/a | not exercised | n/a |
| Inbox | owner, single | any | any | n/a | not exercised | n/a |

## Review detail

| Route | Role | Lifecycle state | Capability | Expected action | Result | Repair / test |
|---|---|---|---|---|---|---|
| Review page, Coding panel | reviewer | open, bound | `review.code` | edit → Unsaved → Saving → All changes saved; Save now uses the same queue | RT pass | S-1, `coding-panel-save-state` |
| Review page, Coding panel | reviewer | open, refresh fails | `review.code` | panel kept, drafts kept, decision held while unsaved | RT pass | S-2 |
| Review page, Coding panel | reviewer | open, schema changed elsewhere | `review.code` | switch held with a notice; drafts visible | RT pass | S-3 |
| Review page, Coding panel | reviewer | open, conflict (409) | `review.code` | other value shown; Reload / Keep mine | RT pass | S-1 |
| Review page, Coding panel | any | finished | read | read-only, no Save now | RT pass | S-1 |
| Review page, Coding card | viewer or plan refusal | any | none | "Coding is not available to you in this workspace."; no Retry | RT pass | S-6, `review-coding-section-remediation` |
| Review page, schema card | reviewer, admin | unbound, nothing published | not `review.schema.author` | says "a workspace owner can set one up" (no "admin") | RT pass | S-6, `coding-schema-archive-bind` |
| Review page, schema card | reviewer | bound to an archived version | `review.code` | "Archived version" marker; stays codable | RT pass | C-1 |
| Review page, bind | admin / reviewer with `review.assign` | concurrent archive of the version | `review.assign` | bind refused, workflow unbound | IT pass | C-4 |
| Review page, decision history | reviewer (first) + second reviewer, multi | first + independent second decision | `review.decide` | each decision keeps its own coding snapshot | IT pass | S-4, `coding-decision-snapshot` |
| Review page, decision history | any | decided, select fields | read | option labels shown; stored value if option removed | RT pass | S-5, `decision-coding-snapshot-labels` |
| Review page, Reviewer Copilot card | owner / reviewer / viewer, Team multi | copilot switched on | `intelligence.run` | status ENABLED | IT pass | AI-1, `team-reviewer-copilot-switch` |
| Review page, Reviewer Copilot card | reviewer, Team multi | switched off after a run | `intelligence.run` | run answers `policy_denied`; no provider call; no plan operation | IT pass | AI-1 |
| Review page, Reviewer Copilot card | any | off for workspace / AI off / not in plan / role / provider unavailable / older API | n/a | state-specific copy; Settings link only with SETTINGS_MANAGE | RT pass (11/11) | AI-1, `copilot-availability` |
| Review page, independence (RP-7 review) | owner, single | escalated, first decision pinned | `review.decide` | an independent second reviewer is required | not exercised (observed read-only in production; see RP-7.md) | RP-7 not applied |

## Monitoring

| Route | Role | Lifecycle state | Capability | Expected action | Result | Repair / test |
|---|---|---|---|---|---|---|
| Deadlines cards | owner | drifted / paused / due soon rows | read | cards equal the Inbox views | IT pass | D-16 |
| Deadlines cards | any | read fails (500 / lost answer) | read | error + Retry; no empty state, no zero cards | RT pass | K, `team-review-monitoring-consistency` |
| Deadlines cards | any | count capped | read | "N+" | RT pass (5000+) | K / L-4 |
| Escalations | owner | RESOLVED / SUPPRESSED row | `review.escalate` | "Resolved — no further actions"; no role sentence; details show actor, time, note | RT pass; IT pass (projection) | E-1, E-2 |
| Escalations | viewer | active row | read only | one "View only" note; no move items | RT pass; IT pass | E-1 |
| Escalations | owner, admin | active, assignee or decider this round | `review.escalate` | Resolve/Suppress disabled with independence reason | RT pass; IT pass | E-1 |
| Escalations | admin without `review.escalate` | active | no bulk authority | Suppress refused `review_bulk_required` (projection = route) | IT pass | E-1 |
| Escalations | reviewer | REASSIGNED, never acknowledged | reviewer-capable | Acknowledge allowed and succeeds | IT pass | E-1 |
| Escalations, reassign | reviewer with `review.assign` | active | `review.assign` | picker marks ineligible people with the reason | IT pass (annotation) | E-1 |
| Escalations, resolve / suppress | owner | active, linked incident | `review.escalate` | incident closed in the same request; text says it does not decide the review | IT pass | E-3 |
| Escalations, deep link | owner | linked row beyond the first page | read | row shown first, focused, details open; failed read offers Retry | RT pass | E-2 |
| Escalations, 390px layout | any | any | any | stacked card, one Actions control | structure only (RT); no screenshot | E-2 |
| Workload | owner | drifted rows | read | per-reviewer overdue / due soon at read time | IT pass | D-16 |
| Workload | any | read fails | read | error alert; no empty state | RT pass | K |
| Workload, capacity cell | any | any | read | "N / 100", no invented band | RT pass | K |
| Quality | any | read fails | read | error + Retry; no empty state | RT pass | K |
| Metrics | any | read fails | read | error + Retry; no zero cards | RT pass | K |
| Metrics / performance, range switch | any | range changed | read | figures reset to Loading; no stale figures under the new label | RT pass | K |
| Reviewer performance, On time | owner | completed with and without a deadline | read | only reviews with a deadline count | IT pass (10/10 after fixture update) | K |
| Monitoring | viewer / reviewer | any | read | role-specific views | not exercised | n/a |

## Settings

| Route | Role | Lifecycle state | Capability | Expected action | Result | Repair / test |
|---|---|---|---|---|---|---|
| Review settings, policy | owner, Team single, no factor | current version | `governance.policy.manage` | Save → "Confirm it's you" → password → saved, version +1, readback | IT pass; RT pass | P-1 |
| Review settings, policy | owner, no factor | recent sign-in (≤ 5 min) | same | approved at start | IT pass | P-1 |
| Review settings, policy | owner, Google/Apple only | any | same | "Sign in again" window, then Continue saves | RT pass; server half IT | P-1 |
| Review settings, policy | owner with TOTP | any | same | factor path; password refused | IT pass | P-1 |
| Review settings, policy | owner, passkey only | any | same | routed to reauth; copy names only accepted factors | RT pass | P-1, P-3 |
| Review settings, policy | reviewer / viewer | any | lacks `governance.policy.manage` | read-only with reason; save refused even with a valid reauth | IT pass; RT pass | P-2 |
| Review settings, policy | owner | stale version | same | 409 before step-up; proof unspent | IT pass | P-5 |
| Review settings, policy | any client | `expectedVersion` missing | same | 400; proof unspent | IT pass | P-6 |
| Review settings, policy | owner | elevated session risk | same | enrolment required with reason | IT pass | P-1 |
| Review settings, step-up flags | owner, multi | flag turned on | same | readiness warning; Save not blocked | IT pass (counts); RT pass | P-4 |
| Review settings, reauth attempts | owner | 5 denials in 15 min | same | 429 at answer; challenge stays PENDING | IT pass | P-8 |
| Review settings, criteria | any | any | any | n/a | not exercised | n/a |
| Coding templates | owner | none installed, concurrent installs | `review.schema.author` | exactly one published version per default | IT pass | C-2 |
| Coding templates | owner | new template → edit draft → publish → bind → archive | `review.schema.author` | lifecycle holds; previous version archived; bound reviews keep their pin | IT pass; RT pass | C-1 |
| Coding templates | owner | draft edited elsewhere | same | 409 with current revision | IT pass | C-1 |
| Coding templates | owner | author draft of a default ("New version") with no published sibling | same | not installed; no "Complete install" | IT pass; RT pass | C-3 |
| Coding templates | admin / reviewer | any | not author | every write control disabled with the reason; no API call | RT pass; IT pass (ADMIN publish 403) | C-1 |
| Coding templates | viewer | any | none | "You do not have access…", no Retry | RT pass | C-1 |
| Settings → AI, Reviewer Copilot switch | owner, Team | AI on | `intelligence.policy.manage` | switch saves `reviewerCopilotEnabled`; audit row | IT pass; RT pass | AI-1 |
| Settings → AI | admin, Team multi | AI on | same | switch off / on | IT pass | AI-1 |
| Settings → AI | reviewer / viewer, Team multi | any | none | state shown, no switch; PUT refused, no row | IT pass; RT pass | AI-1 |
| Settings → AI | owner, FREE | any | plan lacks the copilot | plan-locked; PUT 403 `ENTITLEMENT_REQUIRED` | IT pass; RT pass | AI-1 |
| Settings → AI | owner, PRO | any | no `REVIEWER_OPS_VIEW` | no switch | RT pass | AI-1 |

## External review

| Route | Role | Lifecycle state | Capability | Expected action | Result | Repair / test |
|---|---|---|---|---|---|---|
| Record panel, external review | owner, Team | legacy evidence with no workspace | grant issue | honest no-workspace copy; no form; no request | RT pass | X-3 |
| `POST /v1/external-review/grants` | owner, Team | legacy teamless evidence, after TOTP step-up | grant issue | 400 `invalid_scope`; 0 grants | IT pass | X-3 |
| `POST /v1/external-review/grants` | owner, Team | workspace evidence | grant issue | 201; 1 grant | IT pass (control) | X-3 |
| External review step-up | owner, no factor | any | `EXTERNAL_REVIEW_GRANT_ISSUE` | primary reauth refused (factor only) | IT pass | P-1 |
| External portal journey (J12) | external reviewer | any | any | n/a | not exercised in this change set | n/a |

## Enterprise regression (shared authorities)

| Route | Role | Lifecycle state | Capability | Expected action | Result | Repair / test |
|---|---|---|---|---|---|---|
| Review settings save, Enterprise org (+ ADMINS_ONLY MFA) | owner | any | `governance.policy.manage` | primary reauth refused at start and at spend; factor path only | IT pass | P-1 |
| Governance policy PUT | owner, no factor | recent session | `GOVERNANCE_POLICY_UPDATE` on `workspace_governance_policy` | enrolment required; no reauth row; forged row refused | IT pass | P-7 |
| Governance policy page | owner | any | same | sends `expectedVersion` | not exercised (code change only) | P-6 |
| Command Center / counters, Enterprise | owner | drifted rows | read | figures equal Inbox views | IT pass (`team-rem-r2-enterprise-counters`, `command-center-counter-equivalence`) | D-16 |
| Settings → AI, Organization | org admin | any | governance view | governance view unchanged | RT pass | AI-1 |
| Bulk gate parity, ORGANIZATION kind | every role | n/a | bulk | web flag equals server gate | Unit pass | D-15 |
| Escalation / incident sync, Enterprise | any | any | any | n/a | not exercised separately (same code path) | E-3 |
