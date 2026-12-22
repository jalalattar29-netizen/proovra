import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isMarketingPage, buildManifest } from "../tools/derive-product-manifest.mjs";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const marketing = 'import { MarketingPage } from "../../components/marketing/page-shell/MarketingPage"; export default function Content(){ return <MarketingPage/>; }';
function fixture(files, check) {
  const dir = mkdtempSync(join(tmpdir(), "proovra-marketing-wrapper-"));
  try {
    for (const [name, content] of Object.entries(files)) {
      const file = join(dir, name); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, content);
    }
    check(join(dir, "route/page.tsx"));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
test("the real FAQ server wrapper retains marketing evidence in its local content", () => {
  assert.equal(isMarketingPage(join(root, "apps/web/app/faq/page.tsx")), true);
});
test("the real Why PROOVRA server wrapper retains marketing evidence in its local content", () => {
  assert.equal(isMarketingPage(join(root, "apps/web/app/why-proovra/page.tsx")), true);
});
test("a static route-local TSX content import supplies marketing evidence", () => {
  fixture({ "route/page.tsx": 'import Content from "./Content"; export default function Page(){return <Content/>;}', "route/Content.tsx": marketing }, file => assert.equal(isMarketingPage(file), true));
});
test("a local component with no marketing evidence remains unresolved as marketing", () => {
  fixture({ "route/page.tsx": 'import Content from "./Content";', "route/Content.tsx": 'export default function Content(){return <main>Product</main>;}' }, file => assert.equal(isMarketingPage(file), false));
});
test("a commented import cannot pull a marketing component into the page", () => {
  fixture({ "route/page.tsx": '// import Content from "./Content";\nexport default function Page(){return null;}', "route/Content.tsx": marketing }, file => assert.equal(isMarketingPage(file), false));
});
test("a type-only local import supplies no rendered marketing evidence", () => {
  fixture({ "route/page.tsx": 'import type Content from "./Content";', "route/Content.tsx": marketing }, file => assert.equal(isMarketingPage(file), false));
});
test("a path escaping the route folder supplies no local marketing evidence", () => {
  fixture({ "route/page.tsx": 'import Content from "./../Content";', "Content.tsx": marketing }, file => assert.equal(isMarketingPage(file), false));
});
test("public product journeys keep priority over marketing chrome", async () => {
  const manifest = await buildManifest();
  for (const route of ["/faq", "/why-proovra"]) assert.equal(manifest.rows.find(r => r.routePath === route)?.classification, "PUBLIC_INFORMATIONAL_ONLY");
  assert.equal(manifest.rows.find(r => r.routePath === "/verify")?.classification, "NATIVE_REQUIRED");
  assert.equal(manifest.rows.filter(r => r.classification === "UNRESOLVED").length, 0);
});
