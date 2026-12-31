import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

const src = readFileSync(new URL("../src/mobile-copy.ts", import.meta.url), "utf8");
const mod = ts.transpileModule(src.replace('import { useOptionalLocale } from "./locale-context";',
  'export let locale = "en"; export function setLocale(value:string){locale=value} function useOptionalLocale(){return locale}').replace("const german =", "export const german ="),
  {compilerOptions: {module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022}}).outputText;
const copy = await import("data:text/javascript," + encodeURIComponent(mod));
test("native labels switch languages without changing the source text", () => {
  for (const locale of ["de", "en", "ar"]) {
    copy.setLocale(locale);
    const text = copy.useMobileCopy();
    for (const [en, de] of Object.entries(copy.german)) {
      assert.ok(de.trim(), en);
      assert.equal(text(en), locale === "de" ? de : en);
      assert.deepEqual(de.match(/\{\d+\}/g)?.sort(), en.match(/\{\d+\}/g)?.sort(), en);
    }
    assert.equal(text("WELCOME BACK"), locale === "de" ? "WILLKOMMEN ZURÜCK" : "WELCOME BACK");
  }
});
