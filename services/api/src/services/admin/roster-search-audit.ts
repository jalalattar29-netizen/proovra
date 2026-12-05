/**
 * OA-30 — AN OPERATOR'S ROSTER SEARCH IS AUDITED, WITHOUT COPYING THE TERM.
 *
 * `GET /v1/admin/users?search=` and `GET /v1/admin/workspaces?search=` look
 * people and workspaces up by a name, an address or an id, across every
 * tenant. Global search and the detail views were audited; these were not.
 *
 * WHAT IS RECORDED: who searched, when (the row's own instant), which surface,
 * which structured filters were set, how many rows came back — and, for the
 * term itself, only:
 *   - its CLASS: `email_like`, `id_like`, `domain_like` or `name_like`;
 *   - its length; and
 *   - a KEYED hash (HMAC-SHA256 under the deployment's identity hash secret),
 *     so two searches for the same term can be recognised as the same without
 *     the audit trail becoming a second copy of the personal data searched
 *     for. The raw term is never written.
 *
 * FAILURE SEMANTICS: explicit. The caller awaits this and, when it returns
 * false, does not return the roster: a personal-data lookup that cannot be
 * recorded is not served.
 */
import { createHmac } from "node:crypto";
import type { FastifyRequest } from "fastify";

import { resolveSecret } from "../../config/index.js";
import { emitPlatformAudit } from "../audit/tenant-audit.service.js";

export type RosterSearchTermClass = "email_like" | "id_like" | "domain_like" | "name_like";

const UUID_LIKE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UUID_PREFIX_LIKE = /^[0-9a-f]{8}(-[0-9a-f]{0,4}){0,4}[0-9a-f]*$/i;
const DOMAIN_LIKE = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

export function classifyRosterSearchTerm(term: string): RosterSearchTermClass {
  const t = term.trim();
  if (t.includes("@")) return "email_like";
  if (UUID_LIKE.test(t) || (t.length >= 8 && UUID_PREFIX_LIKE.test(t))) return "id_like";
  if (DOMAIN_LIKE.test(t)) return "domain_like";
  return "name_like";
}

/**
 * Every admin roster that takes a free-text term over names, addresses or
 * organizations. (Lifecycle requests take no free-text term; the admin audit
 * log's own search runs over action / category / resource identifiers and is
 * recorded by its list-view row; global search has its own audit row.)
 */
export type RosterSearchSurface = "users" | "workspaces" | "customers" | "demo_requests" | "contact_sales";
const ROSTER_RESOURCE_TYPE: Record<RosterSearchSurface, string> = {
  users: "user_roster",
  workspaces: "workspace_roster",
  customers: "customer_roster",
  demo_requests: "demo_request_roster",
  contact_sales: "contact_sales_roster",
};

/** The 503 a roster sends when its search could not be recorded. */
export const ROSTER_SEARCH_AUDIT_UNAVAILABLE = Object.freeze({
  error: {
    code: "INTERNAL_SERVER_ERROR",
    message: "The search was not served because its audit record could not be written. Try again.",
    details: { reason: "AUDIT_RECORD_UNAVAILABLE" },
  },
});

const HASH_SECRET_ENV = "IDENTITY_SECURITY_HASH_SECRET";

/** The keyed hash of the normalised term, or null when no secret is configured. */
export function rosterSearchTermHash(term: string): string | null {
  let secret: string;
  try {
    secret = resolveSecret(HASH_SECRET_ENV);
  } catch {
    return null;
  }
  if (!secret) return null;
  return createHmac("sha256", secret)
    .update(`admin-roster-search:v1:${term.trim().toLowerCase()}`, "utf8")
    .digest("hex")
    .slice(0, 32);
}

/**
 * Record one roster search. Returns false when the record could not be
 * written. A request with no search term records nothing and returns true
 * (the paged roster has no single subject; see ADM-022 in admin-users.routes).
 */
export async function auditRosterSearch(
  req: FastifyRequest,
  input: {
    surface: RosterSearchSurface;
    search: string | null | undefined;
    /** Structured filters only (enums, ids, flags, paging). Never the term. */
    filters: Record<string, string | number | boolean | null | undefined>;
    resultCount: number;
    totalCount: number | null;
  },
): Promise<boolean> {
  const term = (input.search ?? "").trim();
  if (term.length === 0) return true;
  const filters: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(input.filters)) {
    if (value !== undefined && value !== null && value !== "") filters[key] = value;
  }
  try {
    await emitPlatformAudit({
      action: "admin.roster_search",
      outcome: "success",
      sourceApp: "API",
      actorUserId: req.user?.sub ?? null,
      actorAuthority: "PLATFORM_ADMIN",
      resourceType: ROSTER_RESOURCE_TYPE[input.surface],
      resourceId: null,
      correlationId: req.id,
      metadata: {
        surface: input.surface,
        termClass: classifyRosterSearchTerm(term),
        termLength: term.length,
        termHash: rosterSearchTermHash(term),
        filters,
        resultCount: input.resultCount,
        totalCount: input.totalCount,
      },
    });
    return true;
  } catch (err) {
    req.log.error({ err, surface: input.surface }, "admin.roster_search_audit_write_failed");
    return false;
  }
}
