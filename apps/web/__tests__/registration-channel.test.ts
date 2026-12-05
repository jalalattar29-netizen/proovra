/**
 * OA-02 — the web app reports where an account is being created.
 *
 * The API records the registration channel once, when it inserts the account
 * (web | native | extension | unknown). The web app says `web`, or `extension`
 * when the person arrived from the browser extension's connect flow. This
 * pins (a) the rule and (b) that every request able to create an account
 * carries it: email registration, the Google/Apple sign-in bodies, the
 * redirect callback, and the nonce the attempt is bound to.
 */
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  CLIENT_CHANNEL_FIELD,
  channelForReturnPath,
  currentClientChannel,
  withClientChannel,
} from "../lib/registration-channel";

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel: string): string => readFileSync(resolve(APP_ROOT, rel), "utf8");

test("the web app reports `web`", () => {
  assert.equal(currentClientChannel(""), "web");
  assert.equal(currentClientChannel("?next=%2Fhome"), "web");
  assert.equal(currentClientChannel("?returnUrl=%2Fcases%2F1"), "web");
  assert.equal(channelForReturnPath(null), "web");
  assert.equal(channelForReturnPath("/home"), "web");
});

test("a sign-up started by the extension's connect flow reports `extension`", () => {
  const next = encodeURIComponent("/auth/extension/continue?client_id=x&state=y");
  assert.equal(currentClientChannel(`?next=${next}`), "extension");
  assert.equal(currentClientChannel(`?returnUrl=${next}`), "extension");
  assert.equal(channelForReturnPath("/auth/extension/continue"), "extension");
  // A look-alike path is not the extension flow.
  assert.equal(channelForReturnPath("/auth/extension/continued"), "web");
  assert.equal(channelForReturnPath("https://evil.example/auth/extension/continue"), "web");
});

test("the channel is added to a body without touching its other fields", () => {
  assert.equal(CLIENT_CHANNEL_FIELD, "clientChannel");
  assert.deepEqual(withClientChannel({ email: "a@b.c", password: "p" }, ""), {
    email: "a@b.c",
    password: "p",
    clientChannel: "web",
  });
  assert.deepEqual(withClientChannel({ provider: "google" }, "?next=%2Fauth%2Fextension%2Fcontinue%3Fa%3D1"), {
    provider: "google",
    clientChannel: "extension",
  });
});

test("every web request that can create an account carries the channel", () => {
  // Email registration and the Google/Apple token exchange on the sign-up page.
  assert.match(read("app/register/page.tsx"), /const payload = withClientChannel\(/);
  // A first Google/Apple sign-in from the sign-in page creates an account too.
  assert.match(read("app/login/page.tsx"), /const payload = withClientChannel\(/);
  // The redirect (authorization-code) callback.
  assert.match(read("app/auth/callback/ui/page.tsx"), /const body = withClientChannel\(/);
  // An SSO attempt (OIDC or SAML) reports it on the start URL; the API carries
  // it through the IdP round trip bound to that attempt.
  assert.match(read("app/login/page.tsx"), /&clientChannel=\$\{currentClientChannel\(\)\}/);
  // The attempt's nonce — the state that survives the provider round trip.
  assert.match(read("lib/oauth.ts"), /JSON\.stringify\(withClientChannel\(\{ provider \}\)\)/);
});

test("the channel is attribution only: no page branches on it", () => {
  for (const file of ["app/register/page.tsx", "app/login/page.tsx", "app/auth/callback/ui/page.tsx"]) {
    const src = read(file);
    assert.doesNotMatch(src, /clientChannel\s*===/, `${file} must not make a decision from the channel`);
    assert.doesNotMatch(src, /currentClientChannel\(\)\s*===/, `${file} must not make a decision from the channel`);
  }
});
