/**
 * OA-41 — the navigation guard and the one administrator-only handoff.
 *
 * `navigationOffers` (tools/native-action-inventory.mjs) refuses any native
 * literal that points into a reserved web console, because an ordinary user
 * offered one is then refused. Settings now carries a row that opens the web
 * administration console for platform administrators only. The guard names
 * that one link instead of being blind to it — and these tests hold that the
 * naming is as narrow as it claims: move the literal, deepen it, or drop the
 * gate, and it is a finding again.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { navigationOffers } from "../tools/native-action-inventory.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const OVERVIEW_FILE = "apps/mobile/src/product/settings-overview.ts";
const OVERVIEW_SRC = readFileSync(resolve(HERE, "../src/product/settings-overview.ts"), "utf8");

test("the real app: no reserved link, and exactly one administrator-only handoff — the console root, from the settings model", async () => {
  const { findings, adminGatedHandoffs } = await navigationOffers();
  assert.deepEqual(findings.map((f) => `${f.file}:${f.line} -> ${f.literal}`), []);
  assert.deepEqual(
    adminGatedHandoffs.map((f) => `${f.file} -> ${f.literal} [${f.classification}]`),
    [`${OVERVIEW_FILE} -> /admin [ADMIN_ONLY]`],
  );
});

test("NEGATIVE — the same console link from any other file is still a finding", async () => {
  const { findings, adminGatedHandoffs } = await navigationOffers({
    sources: [
      { file: "apps/mobile/app/(tabs)/index.tsx", text: OVERVIEW_SRC },
      { file: "apps/mobile/app/(stack)/__negative__.tsx", text: 'Linking.openURL(origin + "/admin");' },
    ],
  });
  assert.deepEqual(adminGatedHandoffs, []);
  assert.equal(findings.filter((f) => f.literal === "/admin").length, 2);
});

test("NEGATIVE — the settings model without its platform-admin gate is a finding", async () => {
  for (const [what, text] of [
    ["visibility no longer follows isPlatformAdmin", OVERVIEW_SRC.replace("showPlatformAdminConsole: isPlatformAdmin,", "showPlatformAdminConsole: true,")],
    ["isPlatformAdmin no longer reads the server field", OVERVIEW_SRC.replace("obj(env.platform).isPlatformAdmin === true;", "caps.SETTINGS_MANAGE === true;")],
  ]) {
    assert.notEqual(text, OVERVIEW_SRC, `the fixture for "${what}" did not change the source`);
    const { findings, adminGatedHandoffs } = await navigationOffers({ sources: [{ file: OVERVIEW_FILE, text }] });
    assert.deepEqual(adminGatedHandoffs, [], what);
    assert.ok(findings.some((f) => f.literal === "/admin"), what);
  }
});

test("NEGATIVE — a path BELOW the console root is a finding even in the gated file", async () => {
  const text = `${OVERVIEW_SRC}\nexport const DEEPER = "/admin/platform/queues";\n`;
  const { findings, adminGatedHandoffs } = await navigationOffers({ sources: [{ file: OVERVIEW_FILE, text }] });
  assert.equal(adminGatedHandoffs.length, 1);
  assert.deepEqual(findings.map((f) => f.literal), ["/admin/platform/queues"]);
});
