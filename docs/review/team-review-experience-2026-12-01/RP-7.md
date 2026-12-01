# RP-7: historical review 8e8db933 — reconciliation proposal

**Status: NOT APPLIED. It needs the owner's separate approval.**

- Nothing was run against production. The facts below were read on 2026-12-01 in the owner's own
  browser session on production `f84da9870`. The only interaction was opening two Details disclosures.
- **Applying it would not release this review's current round.** That round stays pinned and still
  needs an independent second decision.
- This proposal does not block any code change in this change set.

## Affected records

| Record | Id | Facts observed |
|---|---|---|
| Review workflow | `8e8db933-f972-4423-98b0-11f7eb0096ed` (Evidence ref 9A0B1C) | Status Escalated. Assignee: the owner. First decision #1 "Not accepted" by the owner, 29 Nov 2026 16:28:58 Europe/Berlin. "Second review required". Bound to Insurance Review (SIU) version 2. |
| Escalation A | `2a0a228b-6c4d-49e6-97ae-3497c2e5b622` | Warning, Acknowledged, reason Workflow stalled, raised by the owner 24 Nov 2026 11:47:02. Independence: requires an independent second decision because an escalation raised before 27 Nov 2026 requires it. |
| Escalation B | `36a60e3b-b083-4a37-9329-3db1867b481c` | High, Acknowledged, reason Review overdue, raised automatically 9 Nov 2026 14:42:01. Independence: administrative, does not change who decides. Has a linked incident. |

## Why the review is held

- Escalation A was raised before the 2026-11-27 rule change. Its `requires_independent_review` is NULL.
- Under the preserved legacy read rule (`escalationIndependenceCause` with NULL), a person-raised,
  non-integrity escalation forces an independent second decision.
- Escalation B has an automatic sweep reason and never forces.

## What the reconciliation tool would propose

The owner runs it on the production host, inside the API container. `plan` writes only a plan file:

```
pnpm --filter proovra-api ops:review-remediation-reconcile plan --out /tmp/review-plan.json --team <owner workspace id>
```

Expected items for this review. The plan file is authoritative; confirm against it:
- `legacy_administrative_escalations`: escalation A, `requires_independent_review` NULL → `false`.
- Possibly `legacy_escalated_status`, if the review's stored ESCALATED status was set by escalation A
  (NULL → `false` on that escalation); or `legacy_escalated_status_unknown` (report only).
- `escalated_by_backfill` (attribution only), if applicable.

## Effect on the first decision and later rounds

- The first decision is not changed, erased or reinterpreted.
- The current round is pinned (`roundPinnedToSecondReview`): its first decision was recorded while
  escalation A required independence. The tool states for pinned rounds that the round stays pinned and
  its first decision still waits for an independent second decision.
- So applying the reconciliation changes only how escalation A is read in a later round (after a
  reopen).
- With or without reconciliation, the review needs an independent second reviewer. In a single-member
  workspace that means inviting a member with review permission. The page already says so and offers
  Members & access.

## Safeguards if the owner approves

- Apply requires the plan file, its SHA-256 `planHash`, the explicit category list and an operator name.
- It touches only listed records, each in its own transaction, with compare-and-set on the planned value
  and a recomputation of the context facts (status, round, pin, causes). Any difference refuses the item
  as `changed_since_plan`.
- Each change writes a hash-chained tenant audit row `review.remediation.reconcile.applied`
  (correlation = plan hash; operator, record, before and after).
- `compensate --plan … --plan-hash …` undoes exactly what that plan applied, with the same
  compare-and-set and an audit row per record.

## Recommendation

Approve nothing for this review unless the owner wants escalation A to stop forcing independence in
future rounds. It does not unblock the current round. To finish this review, an independent reviewer
must record the second decision.
