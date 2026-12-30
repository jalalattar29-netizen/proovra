import { strict as assert } from "node:assert";
import { test } from "node:test";
import { generalQuestion, helpMode } from "../lib/ai/general-help";

test("internal help never attaches evidence, page context or earlier turns", () => {
  for (const path of ["/evidence","/evidence/abc","/case/abc","/cases","/cases/abc"]) {
    assert.equal(helpMode(path), "general");
  }
  assert.equal(helpMode("/home"), "normal");
  const question = "Wie lade ich den PDF-Bericht herunter?";
  assert.deepEqual(generalQuestion(question), { messages: [{ role: "user", content: question }] });
  const body = JSON.stringify(generalQuestion("https://example.org/evidence/secret user@example.org 12345678-1234-1234-1234-123456789abc"));
  assert.doesNotMatch(body, /example|secret|12345678/);
});
test("public tokens, authentication and admin pages stay off", () => {
  for (const path of [null,"/auth/login","/verify/token","/v/x","/share/token","/portal/abc","/intake/x","/admin","/evidence/%2F"]) {
    assert.equal(helpMode(path), "off");
  }
});
