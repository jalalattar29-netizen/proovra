/**
 * Escalation move verdicts (2026-12-01) — projectEscalationMoves.
 *
 *   1. A closed escalation is STATE for everyone; permission is still
 *      evaluated, so an owner carries no permission reason and a viewer does.
 *   2. An active escalation: permission first (reviewer-capable; review.assign
 *      for reassign; OWNER/ADMIN + review.escalate for suppress — an ADMIN
 *      without review.escalate is refused exactly as the suppress route is).
 *   3. Acknowledge is STATE only on an ACKNOWLEDGED row: REASSIGNED → ACKNOWLEDGED
 *      is allowed by the state machine and so by the projection.
 *   4. Independence applies to resolve and suppress only.
 */
import test from "node:test";
import assert from "node:assert/strict";

import {
  ESCALATION_MOVES,
  escalationRefusalClass,
  isAllowedEscalationStatusTransition,
  projectEscalationMoves,
} from "../dist/index.js";

const owner = { reviewerCapable: true, mayAssign: true, bulkAuthority: true, independenceRefusal: null };
const viewer = { reviewerCapable: false, mayAssign: false, bulkAuthority: false, independenceRefusal: null };
const by = (r, a) => r.viewerActions.find((v) => v.action === a);

test("closed rows are STATE for everyone; permission is reported separately", () => {
  for (const status of ["RESOLVED", "SUPPRESSED"]) {
    const o = projectEscalationMoves({ status, ...owner });
    assert.equal(o.viewerCanAct, true);
    for (const v of o.viewerActions) {
      assert.deepEqual(v, { action: v.action, allowed: false, reason: "escalation_not_active", class: "state" });
    }
    const w = projectEscalationMoves({ status, ...viewer });
    assert.equal(w.viewerCanAct, false);
    for (const v of w.viewerActions) {
      assert.equal(v.class, "state");
      assert.equal(v.permissionReason, "reviewer_required");
    }
  }
});

test("active rows: permission first, with the route's own reasons", () => {
  for (const status of ["OPEN", "ACKNOWLEDGED", "REASSIGNED"]) {
    const w = projectEscalationMoves({ status, ...viewer });
    for (const v of w.viewerActions) assert.deepEqual(v, { action: v.action, allowed: false, reason: "reviewer_required", class: "permission" });
  }
  const adminWithoutEscalate = projectEscalationMoves({ status: "OPEN", ...owner, bulkAuthority: false });
  assert.deepEqual(by(adminWithoutEscalate, "suppress"), { action: "suppress", allowed: false, reason: "review_bulk_required", class: "permission" });
  assert.equal(by(adminWithoutEscalate, "resolve").allowed, true);
  const member = projectEscalationMoves({ status: "OPEN", ...owner, mayAssign: false, bulkAuthority: false });
  assert.equal(by(member, "reassign").reason, "review_assign_required");
  assert.equal(member.viewerCanAct, true);
});

test("acknowledge follows the state machine", () => {
  assert.equal(isAllowedEscalationStatusTransition("REASSIGNED", "ACKNOWLEDGED"), true);
  assert.equal(by(projectEscalationMoves({ status: "REASSIGNED", ...owner }), "acknowledge").allowed, true);
  assert.equal(by(projectEscalationMoves({ status: "OPEN", ...owner }), "acknowledge").allowed, true);
  assert.deepEqual(by(projectEscalationMoves({ status: "ACKNOWLEDGED", ...owner }), "acknowledge"), {
    action: "acknowledge",
    allowed: false,
    reason: "already_acknowledged",
    class: "state",
  });
});

test("independence blocks resolve and suppress only", () => {
  const r = projectEscalationMoves({ status: "OPEN", ...owner, independenceRefusal: "resolver_is_assignee" });
  assert.equal(by(r, "acknowledge").allowed, true);
  assert.equal(by(r, "reassign").allowed, true);
  for (const a of ["resolve", "suppress"]) assert.deepEqual(by(r, a), { action: a, allowed: false, reason: "resolver_is_assignee", class: "independence" });
  assert.deepEqual([...ESCALATION_MOVES], ["acknowledge", "reassign", "resolve", "suppress"]);
});

test("every refusal reason has a class", () => {
  assert.equal(escalationRefusalClass("review_escalation_terminal"), "state");
  assert.equal(escalationRefusalClass("review_bulk_required"), "permission");
  assert.equal(escalationRefusalClass("resolver_decided_this_round"), "independence");
  assert.equal(escalationRefusalClass("review_note_required"), "input");
  assert.equal(escalationRefusalClass("something_new"), "other");
});
