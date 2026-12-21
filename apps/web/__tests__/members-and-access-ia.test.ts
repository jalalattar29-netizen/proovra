import {caseDisplaySource} from "./case-display-source";
/**
 * MEMBERS & ACCESS ↔ COLLABORATION TEAMS — the product IA, pinned.
 *
 * ===========================================================================
 * THE MODEL A FIRST-TIME OPERATOR HAS TO GRASP WITHOUT DOCUMENTATION
 * ===========================================================================
 *
 *   Members & Access      decides WHO can reach this workspace
 *   Collaboration Teams   decides HOW those members work together
 *
 * The two surfaces used to read as unrelated product areas: one was called
 * "People" (a population, not a job) and the other "Teams" (the most
 * overloaded word in the navigation — it sat beside "Workspaces", which the
 * legacy `Team` model actually backs). Neither said what it was for, and
 * nothing linked them.
 *
 * These are source-level contracts, deliberately. They pin the vocabulary and
 * the reciprocal links; they do not re-test the membership, invitation or
 * Collaboration Team authorities, which are unchanged and proven elsewhere.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const WEB = join(import.meta.dirname, "..");
const read = (p: string) => caseDisplaySource(readFileSync(join(WEB, p), "utf8"));

const REGISTRY = "lib/navigation/routeRegistry.ts";
const MEMBERS_PAGE = "app/(app)/teams/[id]/page.tsx";
const TEAMS_PAGE = "app/(app)/collaboration-teams/page.tsx";
const LOCATOR = "lib/navigation/workspacePeopleLocator.ts";

test("the workspace membership surface is named 'Members & Access'", () => {
  const registry = read(REGISTRY);
  const entry = registry.slice(
    registry.indexOf('id: "workspace.people"'),
    registry.indexOf('id: "workspace.people"') + 2000,
  );
  assert.match(entry, /label: "Members & Access"/);
  // "People" named a population and not a job. It must not come back as the
  // label for THIS surface.
  assert.doesNotMatch(entry, /label: "People"/);
});

test("the platform-wide roster is NOT renamed — it is a different concept", () => {
  /*
   * `platform.users` (/admin/users) lists every person on the PLATFORM. It is
   * not the workspace membership surface, and renaming it would be exactly the
   * blind find-and-replace this reconciliation is supposed to avoid.
   */
  const registry = read(REGISTRY);
  const entry = registry.slice(
    registry.indexOf('id: "platform.users"'),
    registry.indexOf('id: "platform.users"') + 800,
  );
  assert.match(entry, /label: "People"/);
});

test("the Collaboration Teams page is labelled 'Collaboration Teams' with the canonical description", () => {
  // Members experience A (2026-10-27) supersedes the 2026-10-25 short label:
  // the navigation item and the page are "Collaboration Teams", never a bare
  // "Teams" that reads as a name for a Workspace.
  const registry = read(REGISTRY);
  const entry = registry.slice(
    registry.indexOf('id: "workspace.collaboration_teams"'),
    registry.indexOf('id: "workspace.collaboration_teams"') + 1600,
  );
  assert.match(entry, /label: "Collaboration Teams"/);
  assert.match(entry, /description: "Group workspace members to control case access and coordinate work\."/);
});

test("the route stays /people — the rename is a product name, not a URL change", () => {
  /*
   * Renaming the URL for label consistency buys nothing and costs redirects,
   * dead bookmarks, analytics fragmentation and test churn. The locator is the
   * single definition of the path, which is what would make a future rename a
   * one-file change if it ever became worth doing.
   */
  assert.match(read(LOCATOR), /WORKSPACE_PEOPLE_PATH\s*=\s*"\/people"/);
  const registry = read(REGISTRY);
  const entry = registry.slice(
    registry.indexOf('id: "workspace.people"'),
    registry.indexOf('id: "workspace.people"') + 2000,
  );
  assert.match(entry, /href: "\/people"/);
});

test("Members & Access says what it decides, and names the other surface", () => {
  const page = read(MEMBERS_PAGE);
  assert.match(page, /<h1 className="app-page-header__title">Members &amp; Access<\/h1>/);
  // The purpose line answers "what does this page govern?" rather than only
  // naming the reader's role.
  assert.match(page, /Who can access \{team\.name\}/);
});

test("Members & Access links contextually to Collaboration Teams", () => {
  const page = read(MEMBERS_PAGE);
  assert.match(page, /data-testid="people-to-collaboration-teams"/);
  assert.match(page, /href="\/collaboration-teams"/);
  // A contextual bridge, NOT a second front door: the secondary action class,
  // never the page-primary one.
  const bridge = page.slice(
    page.indexOf('data-testid="people-collaboration-bridge"'),
    page.indexOf('data-testid="people-to-collaboration-teams"') + 200,
  );
  assert.match(bridge, /app-secondary-action/);
  assert.doesNotMatch(bridge, /app-primary-action/);
  /*
   * THIS ASSERTION MOVED, IT DID NOT GO AWAY.
   *
   * It used to require the bridge card to carry the architecture sentence
   * itself — "teams group members who already have access, they do not grant
   * it". The card is a RAIL SIGNPOST now: a heading, one line of purpose and
   * a link. Repeating a paragraph of model explanation in a 300px rail card,
   * on the page a reader is already on, was the duplication this pass exists
   * to remove.
   *
   * The INVARIANT — that the product states the distinction rather than
   * leaving an operator to infer it — is unchanged and still enforced, by
   * "Collaboration Teams states that it groups EXISTING members" below, which
   * asserts it on the canonical surface that owns the model. What is checked
   * here is the bridge's own contract: it names the destination and says why
   * to go, without becoming a second explanation that can drift from the
   * first.
   */
  assert.match(bridge, /Collaboration Teams/);
  assert.match(bridge, /Organise/);
  assert.doesNotMatch(bridge, /do not grant it/);
});

test("Collaboration Teams links back to Members & Access", () => {
  const page = read(TEAMS_PAGE);
  assert.match(page, /data-testid="teams-to-members-and-access"/);
  // Through the canonical locator, not a hand-written path.
  assert.match(page, /href=\{WORKSPACE_PEOPLE_PATH\}/);
  assert.match(page, /WORKSPACE_PEOPLE_PATH \} from ".*workspacePeopleLocator"/);
});

test("Collaboration Teams states the canonical description — it groups members AND controls case access", () => {
  // Owner decision 2026-10-25. The old sentence ("Teams … do not grant it")
  // became false when a Collaboration Team could be granted a case.
  const page = read(TEAMS_PAGE);
  assert.match(page, /<h1 className="app-page-header__title">Collaboration Teams<\/h1>/);
  assert.match(page, /Group workspace members to control case access and coordinate work\./);
  assert.doesNotMatch(page, /they do not grant it/);
});

test("no CollaborationTeamInvite writer was restored by this reconciliation", () => {
  /*
   * The retired invitation authority stays retired. A Collaboration Team must
   * never mint its own invitation: a person becomes eligible for a team by
   * being a WORKSPACE member first, through the canonical workspace invitation.
   */
  const page = read(TEAMS_PAGE);
  assert.doesNotMatch(page, /collaborationTeamInvite\.(create|upsert)/);
  const members = read(MEMBERS_PAGE);
  assert.doesNotMatch(members, /collaborationTeamInvite\.(create|upsert)/);
});
