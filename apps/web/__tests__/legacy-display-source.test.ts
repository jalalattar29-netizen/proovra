import { test } from "node:test";
import assert from "node:assert/strict";
import { legacyDisplaySource } from "./legacy-display-source";
test("account display projection keeps the actual contrast colour and check mark", () => {
  assert.equal(legacyDisplaySource('<span style={{ color: "#C92C63" }}>{accountCopy.text("✓")}</span>'), '<span style={{ color: "#C92C63" }}>✓</span>');
});
test("account display projection preserves the password-description condition", () => {
  const projected = legacyDisplaySource('{accountCopy.text(showPasswordRules ? (<p id={DESC_ID}>Rules</p>) : null)}');
  assert.match(projected, /\{showPasswordRules \?/);assert.match(projected, /id=\{DESC_ID\}/);
});
test("owned display projection preserves a conditional and uses only the known locale argument", () => {
  assert.equal(legacyDisplaySource('ownedPresentationText(allowed ? "Yes" : "No", locale)'), 'allowed ? "Yes" : "No"');
  assert.equal(legacyDisplaySource('ownedPresentationText(secret, authorize())'), 'ownedPresentationText(secret, authorize())');
});
test("capture projection preserves the cap and expanded blocker predicate", () => {
  const projected = legacyDisplaySource('const visible = issues.slice(0, VISIBLE_LIMIT); {expansionCopy.text(blockers.length > 0 ? (<p>{expansionCopy.text(" more ")}{expansionCopy.text(title.toLowerCase())}</p>) : null)}');
  assert.match(projected, /issues\.slice\(0, VISIBLE_LIMIT\)/);assert.match(projected, /\{blockers\.length > 0 \? \(/);assert.match(projected, /more \{title\.toLowerCase\(\)\}/);
});
test("API bodies, disclosure checks and finalization guards remain verbatim", () => {
  const source = 'if (!authorized) throw Error("Denied"); api.patch("/v1/review", {decision, note}); const finishDisabled = busy || !sessionReadiness.canFinalize;';
  assert.equal(legacyDisplaySource(source), source);
});
test("projection cannot restore a removed condition or repair a bad contrast colour", () => {
  const source = '<span style={{color:"#E64880"}}>{accountCopy.text("✓")}</span> {expansionCopy.text(true ? (<p>Blocker</p>) : null)}';
  const projected = legacyDisplaySource(source);assert.match(projected, /#E64880/);assert.doesNotMatch(projected, /blockers\.length/);
});
