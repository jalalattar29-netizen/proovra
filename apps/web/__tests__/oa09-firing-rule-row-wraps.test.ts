/**
 * OA-09 — the firing-rule row on Observability fits a narrow screen.
 *
 * Found in the browser at 390 px: the row was a grid `auto auto 1fr` whose
 * second column is an unbreakable rule id, so the row was wider than the page
 * and — the page clips horizontal overflow — its detail and the end of its
 * reason were cut off. Nobody had seen it because the rules never fired.
 *
 * jsdom does not lay anything out, so the real check was a browser run at 390 px
 * on an isolated stack (local verification, not part of the repository). This pins the
 * properties that fix it, at the source, so a restyle cannot quietly bring the
 * fixed-column grid back.
 */

import { strict as assert } from "node:assert";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const src = readFileSync(
  resolve(APP_ROOT, "app/(app)/admin/platform/observability/page.tsx"),
  "utf8",
);

/** The object literal assigned to `const <name>: React.CSSProperties = { … };`. */
function style(name: string): string {
  const m = new RegExp(`const ${name}: React\\.CSSProperties = \\{([\\s\\S]*?)\\n\\};`).exec(src);
  assert.ok(m, `${name} not found`);
  return m![1]!;
}

test("the firing-rule row wraps instead of holding fixed columns", () => {
  const row = style("alertRowStyle");
  assert.match(row, /display:\s*"flex"/);
  assert.match(row, /flexWrap:\s*"wrap"/);
  assert.doesNotMatch(row, /gridTemplateColumns/);
});

test("the rule id, its detail and its reason may all break to fit", () => {
  for (const name of ["alertIdStyle", "alertDetailStyle", "alertReasonStyle"]) {
    const s = style(name);
    assert.match(s, /overflowWrap:\s*"anywhere"/, `${name} must be allowed to break`);
    assert.match(s, /minWidth:\s*0/, `${name} must be allowed to shrink`);
  }
  // The reason takes its own full-width line.
  assert.match(style("alertReasonStyle"), /flexBasis:\s*"100%"/);
  // And the detail span actually uses its style.
  assert.match(src, /<span className="adm-help" style=\{alertDetailStyle\}>/);
});

test("a long metric name in the signal lists breaks rather than pushing its value off screen", () => {
  assert.match(src, /<code style=\{\{ \.\.\.tdMonoStyle, minWidth: 0, overflowWrap: "anywhere" \}\}>\{name\}<\/code>/);
});
