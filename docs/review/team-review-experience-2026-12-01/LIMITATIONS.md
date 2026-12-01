# Limitations and work not done (2026-12-01)

Each item is listed once, with why it was not done. Register ids point to `REGISTER.md`.

## Whole change set

1. **Audit outputs** are regenerated on the final tree (`pnpm audit:architecture`, AuditEngineIntegrity
   PASS). One dynamic-resolution exemption in `operations/page.tsx` was re-anchored (:2428 → :2440).
2. **Browser coverage has gaps** (register section H has what ran): the "Sign in again" reauth window,
   the governance page (a 404 on Team), the Copilot with a working AI provider (the isolated stack has
   none, so only the provider-unavailable state was seen), a permission refusal inside the escalation
   dialog (a concurrent resolve was used instead), template draft conflicts and races in the browser
   (covered by integration tests), an RTL locale, and 200 % zoom at 768/390 widths.
3. **Integration runs during implementation ended with exit 1 from the tracked-tree guard**, because
   several implementers edited tracked files at the same time; the tests themselves succeeded. The
   final pass on the finished tree is recorded in the review package.
4. **Some new tests were not run against the old code**: M-1 and L-5 cases (P-7, P-8), L-2 and L-3
   deterministic cases (C-4, D-16), D-16 test 6 and the surfaces test, and the Monitoring consistency
   render file (K). They were written with or after the fix.

## Review settings (A)

5. **No in-dialog Google/Apple id_token proof.** It needs Google and Apple client flows inside the
   modal, which was disproportionate. Those users use "Sign in again". The design is kept in the
   diagnosis notes.
6. **A session signed in 5 minutes ago or less is approved at start with no interaction.** Design
   choice: having a fresh sign-in is the proof.
7. **`stepUpReadiness` counts by role permission only and is capped at 2000 members.** Legacy grants and
   delegated scopes are not counted.
8. **Owner decisions left open:** accept passkeys for review purposes; map upholding a rejection to the
   approve flag (today) or the reject flag (only the label was clarified); keep
   `EXTERNAL_REVIEW_GRANT_ISSUE` factor-only; the 5-minute reauth window; no password fallback for
   factor holders.
9. **The Enterprise governance PUT still checks the version after the proof is spent.** M-1 removed
   primary reauth from that route, and its factor flow was left unchanged.
10. **SMS and WhatsApp challenges got no answer-time denial cap.** They rely on provider-side limits.
11. **`docs/security/review-step-up-action-matrix.md` not edited.** Governed actions did not change;
    only a checkbox headline did.
12. **No legacy-grant MEMBER fixture for `viewer.canManage`.** New grants are refused outside Enterprise.

## Coding templates and coding (B, C)

13. **No unique index on coding schemas.** It needs a migration that only the owner may run, after a
    duplicate scan. The pre-fix install race could have created duplicate published defaults. Read-only
    observation of the owner's production workspace on 2026-12-01 showed exactly six default rows, each
    `v1 Archived`, so none there; other workspaces were not checked (no database access).
14. **An open review bound to an archived version stays writable.** Kept on purpose: archive only stops
    new bindings. The card says "Archived version".
15. **The interrupted-install test is a heuristic** (default slug, version 1, only row, exact catalog
    match). A false "no" only means the owner publishes an untouched install draft from the editor.
16. **`docs/review/remediation-2026-11-27/IMPLEMENTATION-REGISTER.md` (F-27) still says authoring stays
    removed (410).** Only new files were written; this register supersedes it.
17. **The review-layout browser gate does not open the template editor.**
18. **Decisions recorded before this change have no coding snapshot** (or only the finalizing one).
    Nothing historical is rewritten.
19. **Snapshot option labels come from the field's current options.** A removed option shows the stored
    value.
20. **Drafts of an unmounted coding panel are not tracked globally.** After S-2 and S-3 the only unmount
    paths are another review or leaving the page, which the leave dialog guards.

## Reviewer Copilot (D)

21. **An exhausted monthly allowance is not a copilot state.** The run is refused by the plan meter and
    reported by the existing status.
22. **A denied run is not short-circuited before the rate-limit guard and budget reservation.** It spends
    nothing (pinned by a test); the hardening is optional.

## Escalations (E)

23. **The engine still accepts ACKNOWLEDGED → ACKNOWLEDGED** (state machine allows `from === to`). The
    projection and UI no longer offer it.
24. **No stored suppress actor.** The schema has no column; the name comes from the audit row. Older
    rows without an audit row show times only.
25. **Immediate incident close runs on a top-level client only.** Resolves inside a caller transaction
    use the deferred post-commit re-check, with the 15-minute reconciler probe as the backstop.
26. **One incident per (reason, workflow).** Several escalations can share it; the drawer lists up to 5.
27. **New Operations drawer and notice strings are English only.** The remediation guidance has de/ar.
28. **"Escalated reviews" and "Active escalations" count definitions are unchanged.** A review held
    ESCALATED by a disagreement still counts as escalated after its escalations close.
29. **The reassign target is not notified** (diagnosis note). Not in scope of this change set.

## Monitoring and Inbox (F)

30. **Above 5000 deadline candidates the counts are lower bounds ("N+").** `capped = true` itself was not
    exercised, and there is no render test for "N+" on Command Center, workspace admin or analytics
    (no render harness for those pages).
31. **Persisted workload snapshots cannot say "capped".** That needs a column (migration). No metric was
    added; the metric registry lives in shared-runtime.
32. **Paging can still repeat or skip a row that is written between pages,** because the queue order
    contains `updatedAt`. A row leaving the view no longer causes loss. Handoff slices and other queues
    still use cursor + skip.
33. **Not moved to read-time membership:** the Command Center workload engine (its own dueAt-only
    definition) and the reconcile's own gauges (written right after the sweep).
34. **The Metrics service does not apply restricted-case reach** (team-wide figures). Left as is.
35. **D-15 web simplification (`bulkEnabled = canBulk`) not done.** Optional; the invariant is pinned.
36. **Legacy teamless records cannot be offered for external review** (X-3). Known legacy limitation,
    tied to the open population sweep of the evidence tenancy migration.

## CI (G)

37. **ci.yml vitest rpc-timeout excusal still decides from free log text.** It needs a JSON reporter on
    the API unit step and a new rule; not trivial.
38. **The journey minimum stays 55 against 65 real tests.** Raising it is an owner decision.
39. **No suite sharding for the serial API integration suite** (the release critical path). Needs its
    own design.
40. **No forward mutant for the JSON result guard** in `scripts/mutation/forward-evidence-mutations.json`
    (outside scope). The manual mutation check caught each disabled check.
41. **No workflow-text contract test for the CI-2 guard,** and `redis-ping.test.ps1` runs by hand only.
42. **The pgvector `git clone` in the same step has no exit check.**
43. **playwright-e2e discovery does not count runtime skips.** It could use the JSON report and the same
    script; optional.
44. **Not verifiable locally:** the Windows runner (real Chocolatey and feed behaviour, the Memurai
    service name, pwsh 7), the Playwright `errors[]` shape on a globalSetup failure, and how GitHub
    renders the annotations. actionlint is not installed, so the workflows were not linted with it.

## Production data

45. **RP-7 is not applied.** It needs the owner's separate approval, and applying it would not release
    the review's current pinned round. See `RP-7.md`.

## Found in the browser runs (H)

46. **Several sign-ins of one account within minutes raise the session risk** (score 35 seen after about
    four), and the policy panel then refuses password reauth with "unusual sign-in activity". This is the
    designed elevated-risk rule (a factor stays required); whether the threshold suits Team is an owner
    decision.
47. **"Occurred 1 times" in the Operations drawer** comes from shared i18n text pinned by a test outside
    this change set; not changed.
48. **The Workload preview shows "Review ref …", not review titles,** because its summary endpoint returns
    only an id and a priority.
49. **On a 1440 page that cannot scroll further, the Actions menu opens upward,** fully visible below the
    header.
