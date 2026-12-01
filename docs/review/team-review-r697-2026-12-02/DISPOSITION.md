# Independent review of 69768d37b (R697): repairs and disposition (2026-12-02)

Answers the independent review "Team Review release 69768d37b" (2 December 2026). Local work only:
nothing here was pushed, released, migrated or applied to production data. The base is
`69768d37b` (main = production).

## Corrections to the previous summary

- **Roles.** "Members and viewers see read-only versions of each of these" was wrong as a blanket statement.
  An authorized MEMBER codes a review (`review.code`) and runs the Reviewer Copilot (`intelligence.run`).
  What is restricted to OWNER/ADMIN is management: the review policy, the Copilot switch in Settings → AI,
  and escalation moves (`review.escalate`). Custom template authorship (`review.schema.author`) is
  OWNER or platform admin only; a workspace ADMIN does not author templates by role. A VIEWER reads.
- **RP-7.** Applying the reconciliation changes how the legacy escalation is read for later rounds. It
  does **not** release the current pinned round of review `8e8db933-f972-4423-98b0-11f7eb0096ed`: that
  round still needs an independent second decision under the implemented rule. Reconciliation is not
  a way to unblock that review; a different handling of the pinned round would need its own product
  and audit design. `docs/review/team-review-experience-2026-12-01/RP-7.md` already says so.

## R697-01 — account continuity failed open: REPAIRED

**Cause.** `StepUpModal.tsx` read the initiating account (`GET /v1/auth/me`) only after "Sign in again
instead" had opened the window, swallowed errors, and `continueAfterReauth` compared accounts only
when one was known (`if (current.userId && meId !== current.userId)`). An unknown initiator let
Continue run the pending action as whoever was signed in.

**Repair** (`apps/web/components/identity-security/StepUpModal.tsx`):

1. The initiating account is read with the tab's own credential at the moment the continuation
   becomes possible — when a `PRIMARY_REAUTH` challenge starts and when a `reauth_required` refusal
   arrives — i.e. before any sign-in window can open. State: `pending | failed | known(userId)`.
2. "Sign in again" / "Sign in again instead" is disabled ("Checking your account…") while pending and
   is not offered when the read failed: the dialog says so and offers **Retry** (a new read, still
   before any window) or Cancel/Not now. The password path is unaffected (the server checks the
   session's own password).
3. The identity is carried into the window state; it is never read again after a window opened.
   Each read has its own number; a late answer (another read, a cancelled flow) is ignored.
4. Continue refuses unless the initiator is `known` **and** the account signed in now is exactly it.
   Refusals run nothing; the draft stays.

**Tests.**

| Evidence | Result |
|---|---|
| `apps/web/__tests__/render/step-up-reauth-identity-continuity.render.test.tsx` (12 tests, real modal + real apiFetch) on the old code | 7 failed, 5 passed — including the review's reproduction: unknown initiator, B continues → **1 write** |
| the same file on the fix, plus the two existing reauth render files | 24 / 24 pass |
| browser, isolated stack: `e2e/team-review-reauth-return-2026-12-02.spec.ts` | 6 / 6 pass (R1–R6 below) |

## R697-02 — "Sign in again" browser journey: CLOSED on the isolated stack

`e2e/team-review-reauth-return-2026-12-02.spec.ts`, real browser, real popup window, real cookies,
real API and PostgreSQL; each journey reads the policy row back from the database.

| Journey | What it proves |
|---|---|
| R1 same account | window opens; the owner signs in there; Continue saves once (version + 1, reload shows it) |
| R2 different account | another account signs in in the window; Continue says so; **no policy POST is sent**; row unchanged; draft kept after closing |
| R3 identity read fails | `/v1/auth/me` answers 503: no "Sign in again" control, no window, no Continue; Retry → window → same account → saved |
| R4 identity read slow | control disabled "Checking your account…", a forced click opens nothing; Cancel → draft kept, unsaved state, nothing written |
| R5 popup blocked | window.open returns null: blocked notice + new-tab link; sign in in the tab; Continue → saved |
| R6 window closed unsigned | Continue does not save; the server asks to confirm again; Cancel keeps the draft; nothing written |

Limit: the window sign-in uses a password account; the isolated stack has no Google/Apple sign-in. The
window, cookie and return mechanics are the same for those methods.

## R697-03 — successful Copilot browser run: CLOSED on the isolated stack

`e2e/team-review-copilot-stub-2026-12-02.spec.ts` with `e2e/helpers/openai-responses-stub.ts`: a
deterministic local provider on 127.0.0.1 (`OPENAI_BASE_URL`), a dummy key. Owner turns the Copilot on
(DB readback) → the assigned MEMBER runs it on the review page → the fixed brief and a **validated
source** are shown, exactly one provider call (schema `proovra_reviewer_copilot`), one run recorded
`ok` → owner turns it off → the member's card says it is off, a direct POST answers `policy_denied`,
and the provider receives no further call.

Supporting change: `packages/shared-runtime/src/config/test-stack-isolation.ts` no longer reports
`OPENAI_API_KEY` as live when `OPENAI_BASE_URL` is stack-local (the same rule PayPal already had; the SDK
sends the key only to that base). Unit test in `services/api/test/test-stack-isolation.test.ts`.

Limits: the spec needs an API started with the stub settings (`TY_COPILOT_STUB_PORT`); without them it
is skipped with that reason, so the CI `playwright-e2e` stack (no AI provider; J4 covers the
provider-unavailable state there) does not run it. Observed: an identical second request within 20 s is
refused `AI_DUPLICATE_REQUEST` before the policy check (limitation 22); the spec waits out `Retry-After`.

## R697-04 — required roles and lifecycles mapped to evidence

Rows the acceptance matrix marked "not exercised", and where they are covered now:

| Requirement | Evidence | Status |
|---|---|---|
| Inbox / review page, one-member Team owner | `team-closure-2026-11-29` C1, `team-experience-2026-11-29` J1, `review-remediation-journeys` J1 | covered (earlier specs, re-run in the R697 regression) |
| Inbox, viewer | `team-experience-2026-11-29` J2 (viewer gets no refused move), `review-remediation-journeys` J13 (viewer not offered Save view) | covered |
| Reviewer criteria | `team-closure-2026-11-29` C1 ("policy, criteria, coding setup") | covered |
| External portal journey | `review-remediation-journeys` J12 | covered |
| Bulk by role / plan | IT `team-review-d15-x3-gates`; `review-remediation-journeys` J11 | covered |
| Sign in again, all branches | R1–R6 (above) | covered (new) |
| Copilot enable → use → disable | C1–C3 (above) | covered (new, local stack only) |
| Monitoring as viewer / reviewer | — | **not exercised** |
| Governance policy page sends `expectedVersion` | code change only; Enterprise surface (404 on Team) | **not exercised** |
| Escalation ↔ incident sync on Enterprise | same code path as Team (J5) | not exercised separately |
| RP-7 review independence | observed read-only in production | not exercised (production data) |

## R697-05 — CI engineering

| Item | Done |
|---|---|
| Journey floor 55 vs 65 | **Replaced by an inventory.** `e2e/updated-report/required-tests.json` lists the 65 journey tests; `scripts/ci/playwright-json-result.mjs --required=<file>` refuses a run in which a listed test is missing, skipped (unless in `allowedSkips`, empty) or failed, and warns about tests that ran unlisted. The floor equals the inventory (65). 7 new guard tests + an inventory test. |
| Unchecked pgvector `git clone` | **Checked.** `uc1-browser-acceptance.yml` fails the step with an infrastructure annotation; contract test: every `git clone` in that workflow is followed by an exit check. |
| ci.yml rpc-timeout excusal from log text | **Open.** Needs a JSON reporter on the API unit step and a rule over its result; changing the excusal without that would weaken the guard. |
| No forward mutant for the JSON guard; no sharding; runtime skips in discovery | **Open** (unchanged; listed in LIMITATIONS 39, 40, 43). |

## R697-06 — bounds and historical data

- **Duplicate coding templates.** No migration proposed. Read-only scan for the owner to run first
  (production, read-only role):

  ```sql
  SELECT team_id, slug, count(*) AS published
  FROM coding_schemas
  WHERE status = 'PUBLISHED'
  GROUP BY team_id, slug
  HAVING count(*) > 1;
  ```

  An empty result means the application lock protocol (advisory lock + `expectedUpdatedAt`) has held;
  a unique partial index is then optional hardening, not a repair. Non-empty rows need an inventory
  before any decision.
- **Deadline counts above 5000** are lower bounds ("N+"); persisted snapshots cannot carry "capped".
  A scale contract, not a small-Team defect.
- **Paging** still orders by `updatedAt`: a row written between pages can repeat or be skipped.
- **Legacy teamless evidence** stays ineligible for external review (clear refusal; no data repair).
- **Reassigning an escalation does not notify the new assignee.** Owner decision: which channel
  (in-app notification, e-mail) and whether the previous assignee is told. Until decided, reassignment
  is not a complete hand-off.
- **English-only** new Operations strings; RTL not exercised in a browser.

## Disposition of the 49 limitations (`team-review-experience-2026-12-01/LIMITATIONS.md`)

| Kind | Items |
|---|---|
| Closed in this round | 2 (partly: Sign in again, working Copilot), 38 (inventory), 42 (clone check) |
| Intentional or reasonable behaviour — no change | 5, 6, 14, 15, 18, 19, 20, 25, 26, 28, 49 |
| Process notes (no product effect) | 1, 3, 4, 11, 16, 17 |
| Coverage gaps still open | 2 (rest: governance page, in-dialog refusal, template races in a browser, RTL, 200 % at 768/390), 12, 44 |
| Engineering follow-ups | 9, 10, 21, 22, 23, 27, 32, 33, 34, 35, 37, 39, 40, 41, 43, 47 |
| Scale bounds | 7, 30, 31 |
| Need a migration or data work (owner) | 13 (scan first), 24, 36 |
| Owner decisions | 8, 29 (reassign notification), 46 |
| Production data, separate approval | 45 (RP-7; does not unblock the current round) |
| Design choice (privacy) | 48 |

Highest-value follow-ups: 34 (Metrics ignores restricted-case reach — a privacy question), 22 (deny
before rate-limit/budget), 29 (reassign notification), 37 (structured rpc-timeout excusal).

## New limitations from this round

- The Copilot stub journey runs on a local isolated stack only (skipped in CI with its reason).
- The Sign in again journeys use a password account in the window (no Google/Apple on the stack).
- The "different account" notice still says "Reload the page to continue as that account"; a reload
  discards the unsaved draft. Copy unchanged in this round.
