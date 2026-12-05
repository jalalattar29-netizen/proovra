/**
 * REGISTRATION CHANNEL — what this client reports about itself (OA-02).
 *
 * When an account is created, the API records where it was created: `web`,
 * `native`, `extension` or `unknown`. It is attribution for the owner's
 * reporting and nothing else: the API never authorizes anything with it, and
 * a value it does not recognise is simply recorded as `unknown`.
 *
 * This is the web app, so the answer is `web` — except when the person arrived
 * here from the browser extension's "connect" flow (the return path is the
 * extension continuation), in which case the sign-up was started by the
 * extension and says so.
 *
 * Sent with every request that can create an account (email registration,
 * Google/Apple sign-in and its nonce). Existing accounts are never
 * re-attributed: the API writes the channel only when it inserts the account.
 */

/** The request body field the API reads. */
export const CLIENT_CHANNEL_FIELD = "clientChannel";

export type WebClientChannel = "web" | "extension";

/** The web path the extension's authorization flow continues at. */
const EXTENSION_CONTINUE_PATH = "/auth/extension/continue";

/** The query parameters the sign-in and sign-up pages carry their return path in. */
const RETURN_PARAMS = ["next", "returnUrl", "return", "redirect"] as const;

export function channelForReturnPath(returnPath: string | null | undefined): WebClientChannel {
  if (typeof returnPath !== "string") return "web";
  return returnPath === EXTENSION_CONTINUE_PATH || returnPath.startsWith(`${EXTENSION_CONTINUE_PATH}?`)
    ? "extension"
    : "web";
}

/** The channel for the page the person is on now. `web` outside a browser. */
export function currentClientChannel(search?: string): WebClientChannel {
  const query = search ?? (typeof window !== "undefined" ? window.location.search : "");
  if (!query) return "web";
  const params = new URLSearchParams(query);
  for (const name of RETURN_PARAMS) {
    if (channelForReturnPath(params.get(name)) === "extension") return "extension";
  }
  return "web";
}

/** Add the channel to a request body that may create an account. */
export function withClientChannel<T extends Record<string, unknown>>(
  body: T,
  search?: string,
): T & { clientChannel: WebClientChannel } {
  return { ...body, [CLIENT_CHANNEL_FIELD]: currentClientChannel(search) } as T & {
    clientChannel: WebClientChannel;
  };
}
