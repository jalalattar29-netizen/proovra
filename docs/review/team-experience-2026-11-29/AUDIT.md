# Team Review experience — fresh audit and repairs (2026-11-29)

Baseline: `main` = `88533611e`, live in production (API, worker and web all report
`88533611e`; route epoch 7) after the owner applied migration
`20281127120000_review_remediation_policy`. The audit was built from this source and
from fresh execution. Earlier audit reports were not used as facts.

## Method

1. **Source inventories, one row per control**: visibility → handler → request →
   server authorization/validation → persistence → client update → visible feedback.
   - `COVERAGE-inbox.md`: views, filter, paging, row navigation, selection, bulk,
     saved views, Review tools.
   - `COVERAGE-review-page.md`: header, Next step, decision, independence copy,
     step-up, coding, notes, challenges, escalations, layout.
   - `COVERAGE-monitoring-settings-external.md`: SLA, Metrics, Escalations, Review
     settings and step-up, External review, Challenged decisions, Evidence requests.
2. **Read-only inspection of production** at `88533611e` with the owner's account.
   Screenshots are kept as before-evidence outside the repository.
3. **An isolated stack** built from this branch:
   - fresh database (`proovra_tx_audit`, all 402 migrations, local target), local
     Redis and MinIO, recorded e-mail;
   - `/health` reports `isolated: true`, `envFilesLoaded: 0` and no live credential
     names. The e2e runner refuses to start otherwise.
4. **Journeys** (`e2e/team-experience-2026-11-29.spec.ts`): Team subscriptions on
   PERSONAL workspaces, one-member and multi-member; MEMBER and VIEWER roles; 1440,
   768, 390 px and 200 % zoom.

## Classification of what was reported

- **A. Old release only.** "Recorded on closure" wording: not present anywhere in
  `apps/web` at `88533611e`. The screenshots that showed it predate this release.
- **B. Defects in current code** (fixed below unless marked otherwise).
- **C. Design not adequately addressed:**
  - the view selector (7–8 tabs plus a menu);
  - Review tools rows (rejected design);
  - Metrics cards without semantic tone;
  - count-table alignment;
  - the review page's empty column.
- **D. Correct behaviour, poorly explained:**
  - the historical review `8e8db933…` (below);
  - Review settings without a second factor. Already explained, with a "Set up
    two-factor" link; the server always requires step-up to save, and that was
    kept.

## Historical review 8e8db933-f972-4423-98b0-11f7eb0096ed

Its independence requirement is a **deliberately preserved server rule**, not a
frontend block.
- The active escalation was raised by a person on 24 Nov 2026, before the
  2026-11-27 change.
- `requires_independent_review` is NULL (legacy). The legacy rule keeps the rule
  that applied when it was raised (`review-decision-state.ts`).
- In a one-member workspace no one else can confirm, and the assignee cannot
  resolve their own review's escalation. Only two paths unblock it: invite a
  member with review permission, or reclassify the legacy escalation through the
  separate reconciliation tool.

The record was not changed. Reconciliation needs the owner's specific approval of a
read-only plan first (see the release notes for the exact command).

## Repairs (each with regression coverage)

| # | Defect (verified in code) | Fix | Coverage |
|---|---|---|---|
| 1 | Inbox view selector overcrowded: 7–8 tabs plus a menu; separate controls swapped at 1024 px | Two primary tabs ("Assigned to me", "Unassigned") plus "All open reviews" for assigners; every other view in ONE grouped "More views" menu with a one-line explanation; the trigger names a current secondary view; same control at every width; all `?view=` URLs, Back/Forward and refresh kept | render `review-remediation-inbox`, `review-inbox-views`; e2e J1 (4 viewports, no clipped label, Back restores) |
| 2 | Review tools: rejected heading-and-divider rows | Responsive grid of navigation tiles. Each tile has the `app-title-icon` badge, title, purpose and an explicit action line, and the whole tile is the link. Interactive-card hover lift, 2 px focus ring, reduced motion respected, RTL arrow | render `team-review-hub`, `review-remediation-a11y`; e2e J1 (keyboard focus ring) |
| 3 | Confidence slider showed, and on a click or arrow key recorded, a midpoint the reviewer never chose | No slider until a value exists; the number field is the entry; "Not set — type a value from 0 to 100" | render `coding-panel-autosave` (typed first value is exactly what is written), `coding-ir-refresh-and-flush`, `coding-autosave-ordering`; e2e J1 |
| 4 | "Escalation raised." when the server only returned the existing same-day escalation (`created: false`); a ticked independence requirement was silently dropped | The notice says nothing new was raised and, where relevant, that no independent decision was added and how to request one | e2e J2 |
| 5 | "N reviewers eligible to confirm" counted the viewer on an unassigned first round (a one-member workspace read "1 eligible") | The viewer is excluded when nobody is assigned | integration `team-experience-2026-11-29` §1 (fails on `88533611e`: 1 ≠ 0) |
| 6 | Escalation list offered Acknowledge/Reassign/Resolve/Suppress to a VIEWER whom every action route refuses (`reviewer_required`) | The projection applies the same check; the row shows one plain line instead of four disabled buttons | integration §2 (fails on `88533611e`); e2e J2 |
| 7 | Challenged decisions offered resolve moves to members without `review.adjudicate` (refused only after typing a rationale) | The list projects `viewerMayAdjudicate`; the page says who resolves challenges | integration §3 (fails on `88533611e`); e2e J3 |
| 8 | A conflict nobody may adjudicate (`no_eligible_adjudicator`) showed no message | A banner states what is blocked, who can unblock it and the next step, with Members & access | render `team-review-handoff` |
| 9 | Unsaved-coding guard covered only Back and Previous/Next | A document-level guard covers every same-origin link that leaves the page | source; existing F-16 render tests |
| 10 | Review page main column ended after the decision card beside a much taller column | Reviewer notes and the challenge entry moved into the main column | e2e J1 screenshot |
| 11 | Metrics KPI cards were plain panels | The canonical `.app-metric-card` with semantic `neutral/warning/danger` tones (the Deadlines cards' vocabulary), plus a word marker; the metric grid has fixed 4/2/1 columns (no orphan card) | render `team-review-tools-canonical-controls`; e2e J2 |
| 12 | Count tables: group headings centred by browser default and offset; numbers left-aligned; empty groups showed only a heading | `.review-count-table`: right-aligned tabular figures, header included; headings aligned with row labels; "No open reviews." / "No finished reviews yet." rows | e2e J2 screenshots |
| 13 | Bulk: more than 100 selected → misleading "request was not valid" (one bar), or only the first 100 sent silently (Assign / tag) | Refused before sending, naming the cap and the selected count | source; render suites |
| 14 | Any saved-view save failure (including an audit write after creation) was reported as "already exists"; the name is unique across saved views AND saved evidence searches | Only P2002 is a duplicate; other errors surface; the message names both | integration §4; render `review-remediation-inbox` |
| 15 | Blanking an SLA hour field could not clear a stored override (it came back after "saved") | `clearOverrides` resets blanked fields to the default (NULL) | integration §5 (mapping) |
| 16 | Evidence requests copy referred to "the table below" that does not exist | Copy corrected | — |

## Found and NOT fixed in this change (with reason)

- **One-member dead ends from explicit rules** (legal hold, redaction, workspace
  policy, a self-requested independent review). These are explicit rules, so they
  were kept. The banner already says to invite a reviewer. Whether a one-member
  workspace should be able to withdraw its own independent-review request is a
  product decision.
- **A finished single-reviewer round shows as waiting** when a hold, redaction or
  forcing escalation appears later. Recomputation semantics are server-wide;
  needs a design decision.
- **Paging gaps:**
  - Inbox "Load more" pages are lost after an action (page 1 reloads);
  - Previous/Next only see the first 100 rows;
  - reviewer notes are capped at 50 with no paging.
- **Escalation Reassign asks for a raw user id.** It needs a member picker.
- **External review Resend / End sessions** use a page-wide permission rather than
  the row's.
- **Coding schema can be changed on a closed review.** The server has no
  open/closed check.
- **Challenge offered in more places than the server allows:**
  - the viewer action ignores `review.disagree` plus the plan gate;
  - duplicate challenges on one decision are allowed.
- **Unassigned view for a MEMBER** has no claim action.
- **Lower-severity items** are listed in the coverage files: D-07, D-08, D-11,
  D-12, D-14, D-18, M-R1, S-2, S-3, E-3, E-4, X-2, R-2.

## Not verified in a browser (honest gaps)

- External reviewer invitation → portal → revocation journey (source only).
- Bulk partial failure against the live API (render-level only).
- Concurrent tabs and a step-up cancellation were covered by the 2026-11-28 suite
  (re-run on this stack: see the release record), not re-designed here.
- Arabic and very long Unicode coding text: covered by existing render tests, not
  re-driven in the browser.
