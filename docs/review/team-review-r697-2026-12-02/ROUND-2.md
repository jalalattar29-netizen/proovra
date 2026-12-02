# Round 2 (2026-12-02): production insert failures, Review UX, open items

Local work only. Nothing pushed, released, migrated or written to production. Base: production
`69768d37b`. R697 repairs (`547cc44a8`, `228336591`) are kept.

## 1. The two production insert failures

| | Saved Review view | Review policy save |
|---|---|---|
| Sentry | issue 165133362, event 804d5361… (3 events, 2026-12-02 00:00–00:02 UTC) | issue 165134509, event e0d43488… (1 event, 00:09 UTC) |
| Route | `POST /v1/reviewer-ops/saved-views` | `POST /v1/reviewer-ops/sla-policy` |
| Code path | `createReviewerOpsSavedView` → `savedSearchView.create()` | `updateWorkspaceGovernancePolicyWithVersion` → `workspaceGovernancePolicy.create()` (first save: no row) |
| Error | `PrismaClientKnownRequestError` **P2011** "Null constraint violation on the (not available)", unhandled (`auto.function.fastify`) | same |
| State before | the workspace had **0** saved views (read through the app, 2026-12-02) | policy `version: 0`, no stored workspace values: **no row** |

**What is established.**

- Both are PostgreSQL **NOT NULL violations (SQLSTATE 23502)** on an INSERT. Neither is a password,
  permission or validation outcome.
- **Why the column reads "(not available)".** `@prisma/adapter-pg` 7.4.2 maps 23502 to
  `NullConstraintViolation` and takes the column from the error DETAIL's `Key (…)`. A NOT NULL
  violation's DETAIL is "Failing row contains (…)", so the column is never named. The original
  PostgreSQL message, which does name it, is in `meta.driverAdapterError.cause.originalMessage`.
  The API logged only the Prisma message, and Sentry's Fastify capture carried no extras.
- **Neither path nor the schema changed in this release.** `f84da9870..69768d37b` does not touch
  `saved-queue-views.service.ts`, `governance.service.ts`, `schema.prisma`, the Prisma packages or
  `db.ts`.
- **On a freshly migrated database both first creates succeed.** Columns there:
  - `id`: NOT NULL, default `gen_random_uuid()`.
  - `updated_at`: NOT NULL with no default; Prisma supplies it (`@updatedAt`).
  - The other NOT NULL columns without a default are set by the code.

  So the production database differs from what the migrations produce. The same failure class
  reproduces in the isolated stack (§2): an injected 23502 gives the identical
  "(not available)" P2011.

**The causes, confirmed by the owner's read-only diagnostic (2026-12-02, production, exit 0).** Neither is an `id` default (both ids default to `gen_random_uuid()`).

- **Saved view.** `saved_search_views` carries the legacy camelCase columns `"teamId"`,
  `"createdByUserId"`, `"queryJson"` (NOT NULL, no default), plus `"createdAt"` / `"updatedAt"`
  (with defaults), beside the mapped snake_case columns. Each set has its own FKs; there are no
  triggers. Prisma writes `team_id`, so `"teamId"` stays NULL: 23502.
- **Policy.** `workspace_governance_policies.metadata_redaction_default` is NOT NULL with no default,
  while the schema and every migration declare it nullable (NULL = no override = the default
  redaction policy). The first create leaves it NULL: 23502. The password confirmation is not
  involved: it succeeds, then the write fails.
- Production also has **no FKs** on `workspace_governance_policies`. Both tables had **0 rows**.

**Production database work IS required.** The forward repair is migration
`20281202090000_review_insert_drift_repair`, a non-destructive REPAIR: it relaxes NOT NULL on the
three unmapped legacy duplicates (after checking each has a same-type mapped twin), restores the
policy column's nullability, and ensures the unique indexes and policy FKs. Nothing is dropped.
Retiring the duplicates is a later CONTRACT_DROP, kept as a reviewed draft
(`saved-search-views-legacy-contract-drop.draft.sql`). Its preconditions, compatibility, tests,
release interaction and exact owner procedure are in `PRODUCTION-REPAIR.md`. Reproduced on an isolated
database carrying the exact drift (`test/fixtures/production-review-insert-drift-2026-12-02.sql`):

- the real API failed both first creates, and the log named `teamId` and
  `metadata_redaction_default`;
- after `safe-migrate deploy` both succeed.

**How the drift went unnoticed, and what now catches it.**

- `full-production-schema-audit.mjs` reports three new CRITICAL kinds:
  - `EXTRA_REQUIRED_COLUMN`: NOT NULL, no default, not mapped by the model;
  - `REQUIRED_DB_OPTIONAL_PRISMA_NO_DEFAULT`;
  - `MISSING_DB_DEFAULT` for `dbgenerated` / `autoincrement` fields.

  Scalar list columns now count as mapped. On the isolated drift DB the audit names exactly the
  production blockers, and they are gone after the repair.
- The runtime schema gate declares two requirements supplied by the repair, so a release of this
  change set is refused until the migration has run. Before: FAIL naming the migration; after:
  PASS (116).
- The audit also reports two latent mismatches present in **every** database built from the
  migrations: `departments.organization_id` and `delegated_admin_grants.organization_id` are NOT
  NULL with no default, while the schema says optional. Every current writer supplies the value,
  so nothing fails today. Left as a follow-up; not part of this repair.

**What the code changes do (beside the repair).**

- **Next time the column is named.** `server.ts` `readPrismaDiagnostic` now reads
  `meta.driverAdapterError.cause`. It keeps the SQLSTATE plus, for 23502, the column and relation
  from PostgreSQL's message (identifiers only; the DETAIL with row values is never read). These go
  to:
  - the `request.failed.database_error` log line (`db`);
  - the request's Sentry event (context `database`, tags `db.sqlstate`, `db.prisma_code`).

  Tests: `services/api/test/prisma-not-null-diagnostic.test.ts`, on the exact error shape captured
  from Prisma 7.4.2 against PostgreSQL. The source contract
  (`production-phase-o-stage-4-central-error-handler.test.ts`) is updated without loosening its
  bounds.
- **Task-specific messages.**
  - A failed view save says "Couldn't save this view. Your entries are kept."
  - A failed policy save says "Couldn't save these settings. Your changes are kept."
  - Both add "Reference: <request id>" for correlation. Neither says "Your evidence data has not
    been changed" (`lib/feedback/save-failure.ts`).
  - The identity dialog, when the confirmed save fails, says neutrally: "The action did not
    complete. Close this to return to the page; what you entered there is kept."
- Nothing hides the exception or reports success after a failed write. The API still answers 500
  `DATABASE_ERROR` and captures to Sentry.

These failures are **not repaired in production** until the owner runs the migration (PRODUCTION-REPAIR.md).

## 2. First-create journeys (isolated stack; a new workspace has no views and no policy row)

`e2e/team-review-first-create-2026-12-02.spec.ts`. Its fault is a BEFORE INSERT trigger scoped to
the test workspace that raises SQLSTATE 23502: the production error class. The API log shows
P2011 "Null constraint violation on the (not available)", as in Sentry.

| Journey | Result |
|---|---|
| F4 cancel creation | no request, no row |
| F3 blank name; 120-char limit | never sent; `maxlength=120` |
| F5 storage failure on the first view | "Couldn't save this view. Your entries are kept. Reference: …"; name kept; no row; no success. Retry after the fault is cleared saves |
| F1 private view | listed after reload; Apply opens its view |
| F3 duplicate name | refused naming it; entry kept; one row |
| F2 shared view | stored `TEAM`; the member sees it and not the owner's private one |
| P2 storage failure on the first policy create | "Couldn't save these settings. Your changes are kept. Reference: …"; dialog says the neutral sentence; draft kept, state "unsaved"; no row |
| P2 retry | **asks "Confirm it's you" again**: the first confirmation was spent on the failed attempt. Then saved |
| P1 first create | version 0 → confirm → row created, version 1, read back after reload |
| P1b next save | version 2 |
| P3 stale second tab | "Someone changed this policy since you opened it, so nothing was saved."; row unchanged |

Concurrent first creates, on real PostgreSQL
(`services/api/test/governance-policy-first-create-race.integration.test.ts`, 3 tests):

- Two creates with `expectedVersion: 0` at once leave exactly one row (version 1). The loser is a
  `GovernancePolicyVersionConflictError` and writes nothing.
- A stale version against a missing row is refused, not created.
- Create, then an update with version 1, gives version 2. A save with the old version is refused
  and changes nothing.

There was no such test for the review policy before; the existing race test covered the AI policy.

## 3. Template picker: Cancel and close

**In production** (`reviewer-ops/b3ef8296…`, read only; opening and Cancel send nothing):

- The review is bound to "Incident Investigation (version 2)". "Change coding schema" opens an
  inline picker.
- Cancel existed and worked (focus returned, no request), but as faint ghost text.
- Escape worked only on the listbox trigger.
- There was no way to collapse the assessment fields.

**Now:**

- Cancel is a visible secondary button.
- Escape anywhere in the open picker closes it. It sends nothing and returns focus to
  "Change template". An open listbox closes first: Escape is consumed there.
- The assessment card has **Hide assessment / Show assessment** (`aria-expanded`):
  - the panel stays mounted (drafts, saves and the leave-page guard keep working) and the
    template stays bound; no request is made;
  - the choice is remembered per review in this browser.
- Changing or removing a template stays on "Change template" with its confirmation.

## 4. Product language

- "Coding schema" becomes "Review template"; "Coding" becomes "Assessment"; "Bind schema" becomes
  "Use template"; "Change coding schema" becomes "Change template".
- The default catalog's "Verdict" field is shown as "Recommendation", with "Your recommendation.
  The review decision is recorded separately."
- A template author's own labels are shown as written.
- API names, database fields, data attributes and stored values are unchanged.
- Shared refusal sentences (`packages/shared`) and the step-up matrix label "Bulk assessment
  tagging" are updated with the doc that pins them.
- These Review strings are English only (no translation catalogue exists for them).

**Saved versus complete:**

- The header shows "N required fields remaining" or "All required fields filled", from the
  server's coverage, which is re-read after every save.
- A save with required fields still empty reads "Saved · N required fields remaining".
  "All changes saved" now also means nothing required is empty.
- Autosave and Request information are never blocked. The complete-assessment policy still applies
  only at approve/reject, for reviews started after it was turned on.

## 5. Floating support chat

**What changed:**

- Review pages no longer render the inline "Assistant" header entry; the platform's floating
  launcher is shown there as on every page.
- The original overlap is fixed for every page, not only Review: while the launcher's box lies
  over a visible link, button or field, it **yields**. It turns transparent and click-through, and
  shows itself again on keyboard focus. Checks run on scroll, resize and a 700 ms interval.
- The open chat panel never yields. Dialogs and menus stack above it (z-index 100000 against 50).
- The Reviewer Copilot is unchanged.

**Evidence:**

- `e2e/team-review-ux-2026-12-02.spec.ts` U4 at 1440, 768 and 390, five scroll positions each: no
  visible overlap.
- At each width the chat opens from the launcher.
- `e2e/review-remediation-a11y.spec.ts` #3 now expects the launcher on six Review pages at four
  layouts (200 % zoom included), with no visible overlap at five scroll positions.

## 6. Previously open items

| Item | Done |
|---|---|
| Structured API timeout excusal | `ci.yml` writes vitest's JSON report beside the dot log. `vitest-rpc-timeout-excusal.sh <log> <json>` reads every pass/fail fact from the report's counts; a missing, unreadable or malformed report is never excused; unhandled-error blocks are still read from the log. Tests: `ci-rpc-timeout-excusal.test.ts` (10). |
| Monitoring browser journeys, MEMBER and VIEWER | `e2e/team-review-monitoring-roles-2026-12-02.spec.ts`: sections offered per role; Metrics not offered and its API refused (403) for both; "Assigned to me" and "Active escalations" equal database counts; the member has no Reassign/Suppress; the viewer is view-only with no move; Workload loads. |
| In-app notice on escalation reassignment | The bell's existing escalation source (same visibility rules: restricted cases filtered) now names a committed reassignment: "Escalation reassigned to you: …", message `escalation.assigned` with `reassigned: 1` (translations en/de/ar in `packages/shared`). The person who moved it gets no item. Integration test: `escalation-actions-and-incident-sync.integration.test.ts` (14). |

## Remaining

- The production failures (§1): approval of the push, then the migration by the owner
  (PRODUCTION-REPAIR.md). **Owner action.**
- Google/Apple sign-in in the reauth window and the Copilot stub journey are local-stack only.
- Emails for a reassigned escalation: none (the in-app notice is the channel chosen).
- RP-7: separate; it does not unblock the pinned round.
