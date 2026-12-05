/**
 * THE BROWSER THAT STARTED A SIGN-IN FINISHES IT (IDENT-014).
 *
 * State and RelayState prove the server issued a sign-in, not that this browser
 * asked for it. Without a binding, someone can start a sign-in with their own
 * account and hand the victim the callback, and the victim ends up working inside
 * the attacker's session (login CSRF). A short cookie derived from the state ties
 * the callback to the browser that started it.
 *
 * The cookie is derived from the state, so nothing new is stored and any instance
 * can check it. SAML delivers its answer as a cross-site POST, which a Lax cookie
 * does not survive, so it is `None` wherever the cookie can be `Secure`.
 */
import { timingSafeEqual } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";

import { isProovraProductionRequest } from "../../http/cors-origin-policy.js";
import { hashStateToken } from "./sso-hardening.service.js";

export const SSO_BIND_COOKIE = "proovra_sso_bind";
const SSO_BIND_TTL_SECONDS = 15 * 60;

function bindingValue(stateRaw: string): string {
  return hashStateToken(`browser-binding:${stateRaw}`);
}

function secureRequest(req: FastifyRequest): boolean {
  const origin = typeof req.headers.origin === "string" ? req.headers.origin : undefined;
  return (
    process.env["SSO_COOKIE_SECURE"] === "true" ||
    Boolean(process.env["SSO_COOKIE_DOMAIN"]) ||
    isProovraProductionRequest(req.headers.host, origin)
  );
}

export function setSsoBrowserBinding(
  req: FastifyRequest,
  reply: FastifyReply,
  stateRaw: string,
): void {
  const secure = secureRequest(req);
  reply.setCookie(SSO_BIND_COOKIE, bindingValue(stateRaw), {
    httpOnly: true,
    secure,
    sameSite: secure ? "none" : "lax",
    path: "/v1/auth",
    maxAge: SSO_BIND_TTL_SECONDS,
  });
}

export function ssoBrowserBindingMatches(req: FastifyRequest, stateRaw: string): boolean {
  const cookies = (req as FastifyRequest & { cookies?: Record<string, string | undefined> }).cookies;
  const presented = cookies?.[SSO_BIND_COOKIE];
  if (!presented) return false;
  const expected = Buffer.from(bindingValue(stateRaw));
  const actual = Buffer.from(presented);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function clearSsoBrowserBinding(reply: FastifyReply): void {
  reply.clearCookie(SSO_BIND_COOKIE, { path: "/v1/auth" });
}

/*
 * THE ATTEMPT'S REGISTRATION CHANNEL TRAVELS WITH ITS BINDING (OA-02).
 *
 * A first SSO sign-in can create the account (JIT), and the owner's reporting
 * records where an account was created: web, native, extension or unknown. The
 * client says which when it starts the attempt (`clientChannel` on the start
 * route); the answer comes back from the IdP, not from the client, so the
 * statement has to survive the round trip. It rides in a second short cookie
 * beside the binding one, with the same attributes, and its value is tied to
 * THIS attempt's state — a cookie left by an earlier attempt attributes
 * nothing.
 *
 * Attribution only. Nothing authorizes with it; a missing, stale or malformed
 * cookie reads as "unknown", never as a guess and never as a refusal. A native
 * attempt is identified by its hand-off row, not by this cookie.
 */
export const SSO_CHANNEL_COOKIE = "proovra_sso_channel";
const SSO_REPORTABLE_CHANNELS = new Set(["web", "extension"]);

function channelProof(channel: string, stateRaw: string): string {
  return hashStateToken(`attempt-channel:${channel}:${stateRaw}`);
}

/** Record what the client reported for this attempt. Unreportable values record nothing. */
export function setSsoAttemptChannel(
  req: FastifyRequest,
  reply: FastifyReply,
  stateRaw: string,
  reported: unknown,
): void {
  const channel = typeof reported === "string" ? reported.trim().toLowerCase() : "";
  if (!SSO_REPORTABLE_CHANNELS.has(channel)) {
    // Nothing was reported for THIS attempt: an older attempt's cookie must not speak for it.
    reply.clearCookie(SSO_CHANNEL_COOKIE, { path: "/v1/auth" });
    return;
  }
  const secure = secureRequest(req);
  reply.setCookie(SSO_CHANNEL_COOKIE, `${channel}.${channelProof(channel, stateRaw)}`, {
    httpOnly: true,
    secure,
    sameSite: secure ? "none" : "lax",
    path: "/v1/auth",
    maxAge: SSO_BIND_TTL_SECONDS,
  });
}

/** What the client reported when it started THIS attempt, or "unknown". */
export function readSsoAttemptChannel(req: FastifyRequest, stateRaw: string): "web" | "extension" | "unknown" {
  const cookies = (req as FastifyRequest & { cookies?: Record<string, string | undefined> }).cookies;
  const presented = cookies?.[SSO_CHANNEL_COOKIE];
  if (!presented) return "unknown";
  const dot = presented.indexOf(".");
  if (dot <= 0) return "unknown";
  const channel = presented.slice(0, dot);
  if (!SSO_REPORTABLE_CHANNELS.has(channel)) return "unknown";
  const expected = Buffer.from(channelProof(channel, stateRaw));
  const actual = Buffer.from(presented.slice(dot + 1));
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return "unknown";
  return channel as "web" | "extension";
}

export function clearSsoAttemptChannel(reply: FastifyReply): void {
  reply.clearCookie(SSO_CHANNEL_COOKIE, { path: "/v1/auth" });
}
