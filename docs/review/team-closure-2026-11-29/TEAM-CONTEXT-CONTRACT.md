# Team product contract: the active work context

This answers owner observation UX-12 from the independent review of PR #14. It is the product
rule the context code now follows. The code is not treated as proof of intent: where the code
and the product documents disagree, this document says so and resolves it.

## 1. What a Team user works in

TEAM is a **tier of the subscriber's Personal Workspace**, not a separate workspace. This is
the canonical model (`docs/architecture/proovra-domain-model.md` §1 and the model correction of
2026-11-23; `architecture-invariants.md:59`; `current-to-target-domain-map.md:35`;
`team-vs-workspace.md`).

| Concept | What it is | Does an ordinary Team user interact with it? |
|---|---|---|
| Account (`User`) | The person signing in. | Yes: their sign-in and own settings. |
| Subscription / plan (`Subscription`, `Entitlement`) | Belongs to the **person** (the billing owner). A workspace's effective plan is its owner's plan (`resolveWorkspaceEffectivePlan`). | Only the owner (billing). |
| Billing owner | The workspace owner, for a Personal Workspace. | Only the owner. |
| Personal Workspace (`Team` row, `isPersonal`, kind PERSONAL) | The owner's workspace; with PRO/TEAM it is **multi-member**. | Yes, as "the workspace". Invitees see it by the owner's name, with `shared: true`. |
| Shared context | The owner's Personal Workspace, as an invitee sees it. | Yes. It is the one place their team works. |
| Collaboration Team (`CollaborationTeam`) | A group of members **inside** a workspace (placement, seats). | Only through review placement rules, if the policy requires placement. |
| Organization (`Organization`, CUSTOMER) | Enterprise only. Workspaces under a customer organization. | Enterprise users only. |
| `Organization` SYSTEM container | An internal bootstrap object every workspace row carries. | **Never.** |
| Membership and roles (`TeamMember`: OWNER / ADMIN / MEMBER / VIEWER) | What a person may do in a workspace. | Indirectly: actions are offered or explained by role. |
| `teamId` / `workspaceId` / `x-proovra-workspace-id` | Tenant identifiers that isolate data. | **Never** as a choice. They stay on every request and every authorization check. |

## 2. The rule

1. An ordinary Team user has **one understandable work context**: the Team workspace they
   belong to. It is resolved automatically:
   - **Server:** when the account pointer is empty or no longer usable,
     `resolveSoleEntitledSharedTeamWorkspace` selects the one shared Personal Workspace that
     meets all of these, and moves the pointer to it:
     - the person holds an ACTIVE, enterable membership there (the same membership authority
       as a manual switch);
     - its owner's plan includes Team review (TEAM or ENTERPRISE);
     - the person's own plan does not.

     Two or more candidates means nothing is guessed. A person with their own Team plan keeps
     their own space. An explicit choice (a valid pointer) is never overridden.
   - **Web:** a Review page opened in the person's own FREE Personal Space, while they belong to
     exactly one shared workspace, offers "Switch to <owner's workspace>" instead of an upgrade
     prompt (`SurfaceGate`, `surface-gate-switch-team`).
   - **Web:** no Review surface asks the user to "Select a workspace" while the context is still
     loading. A loaded context always names one, so these surfaces now show "Loading workspace…".
2. **Legitimate multi-context access is preserved:** members of several shared workspaces and
   Enterprise users keep the account-menu switcher and their explicit choice.
3. **Isolation is unchanged:** no tenant id was removed, no permission check was weakened, and no
   PERSONAL row was converted into an Organization.

## 3. Conflicts found, and how they were resolved

| Conflict | Resolution |
|---|---|
| `docs/operations/workspace-operating-model-runbook.md:40` described "Team Workspaces" and a switcher between them: the retired model. | Corrected in place. |
| `platform-context.service.ts` fell back to the person's **own** Personal Space on every empty or stale pointer. A FREE member of one Team was put in a space where every Review page reads as an upgrade. | Sole-entitled-workspace resolution (above). It is covered by the closure integration suite §11: one candidate, two candidates, own Team plan, and an explicit own-space choice. |
| `SurfaceGate` offered only "Switch to your Personal Space". | It also offers the single shared workspace (the mirror case). |
| `useTeamId` / `useTeamWorkspaceGate` read every PERSONAL scope as "no team workspace", so `investigation/reviewers` never loads in a Team Personal Workspace. | **Not changed in this closure.** The page is outside the Review surfaces. It is recorded in the register as a follow-up (CTX-2). |
| Direct `/reviewer-ops/:id` links (for example from e-mail) never switch workspace. | **Not changed.** Resolving a review id to its workspace needs a new record resolver with its own authorization review. Recorded as CTX-3, with the consequence: a person in the wrong context sees a load error and must switch from the account menu. |

## 4. Ordinary reviewing stays simple

- An authorized reviewer can complete a normal review alone. A second decision is required only
  by an explicit rule (escalation, legal hold, redaction, or the workspace policy), and the page
  names the cause and the next action.
- Coding and governance policies are optional. With no coding schema, coding is shown as
  optional and does not block a decision, unless the "complete coding" policy is on.
- Lifecycle (queued, in review, archived…), decision outcome and escalation status are presented
  separately. See the register, UX-06.
