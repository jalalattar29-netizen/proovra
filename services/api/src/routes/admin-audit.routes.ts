import type { FastifyInstance, FastifyRequest } from "fastify";
import { PLATFORM_ADMIN_AUDIT_ACTION_PREFIXES } from "../services/platform-audit-action-families.js";
import { z } from "zod";
import { neutralizeSpreadsheetFormula } from "../services/reporting/csv-export.js";
import { createErrorResponse, ErrorCode } from "../errors.js";
import { requirePlatformAdmin } from "../middleware/require-platform-admin.js";
import { trustedClientIp } from "../middleware/client-ip.js";
import { enforceRateLimit } from "../services/rate-limit.js";
import { listAdminAuditLogs } from "../services/platform-audit-log.service.js";
import { verifyAdminAuditChainRecorded } from "@proovra/shared-runtime";

import { emitPlatformAudit, emitAdminManualAudit } from "../services/audit/tenant-audit.service.js";
import { envPlatformAdminIds } from "../services/platform-admin.service.js";
import { prisma } from "../db.js";

/** The longest tail the console may ask for (the service's own cap). */
const ADMIN_AUDIT_VERIFY_TAIL_MAX = 50_000;

const PostBodySchema = z.object({
  action: z.string().min(1).max(128),
  category: z.string().max(64).optional(),
  severity: z.enum(["info", "warning", "critical"]).optional(),
  source: z.string().max(64).optional(),
  outcome: z.enum(["success", "failure", "blocked"]).optional(),
  resourceType: z.string().max(64).optional(),
  resourceId: z.string().max(128).optional(),
  requestId: z.string().max(64).optional(),
  metadata: z.record(z.string(), z.unknown()).optional().default({}),
});

/**
 * The list read's query, validated like the writer's body above.
 *
 * `limit` was parsed by hand and silently fell back to 20 on garbage; the
 * filters were read straight off `req.query` with no bound at all. Bounded
 * here so a pathological value is a 400 rather than an unbounded scan.
 * `cursor` is the id of the last row shown — the shape the list has always
 * accepted — and the response now says whether there is anything past it.
 */
const ListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
  cursor: z.string().trim().max(128).optional(),
  // An empty filter is "no filter", exactly as it was; only the length is new.
  action: z.string().trim().max(128).optional(),
  category: z.string().trim().max(64).optional(),
  severity: z.string().trim().max(32).optional(),
  outcome: z.string().trim().max(32).optional(),
  source: z.string().trim().max(64).optional(),
  search: z.string().trim().max(128).optional(),
  // PHASE 5 §11 — the investigation filters the page could not ask for.
  //
  // "Which of these were people and which were jobs" and "what did THIS
  // operator do" are the first two questions of an incident review, and
  // neither had a parameter: an operator could narrow by action or category
  // and then read UUIDs. Both are DB-side, like every other filter here, so
  // the screen and the export can never disagree about what was matched.
  actorType: z
    .enum(["HUMAN", "SERVICE", "WORKER", "SYSTEM", "SUPPORT_CONTEXT", "UNKNOWN_LEGACY"])
    .optional(),
  actorUserId: z.string().trim().uuid().optional(),
  workspaceId: z.string().trim().uuid().optional(),
  organizationId: z.string().trim().uuid().optional(),
  requestId: z.string().trim().max(64).optional(),
  /** Inclusive UTC bounds. */
  from: z.string().trim().datetime({ offset: true }).optional(),
  until: z.string().trim().datetime({ offset: true }).optional(),
  /**
   * OA-42 — `platform_admin` narrows to platform administrative events (the
   * rule is `platformAdminScopeClauses`); `all` or absent is every source.
   * The Admin activity page asks for `platform_admin` by default.
   */
  scope: z.enum(["platform_admin", "all"]).optional(),
  /**
   * OA-42 — `changes` leaves out the pure-read records (lists, detail views,
   * searches: AUDIT_READ_ONLY_ACTIONS); `all` or absent includes them. The
   * Admin activity page asks for `changes` by default. Independent of `scope`.
   */
  activity: z.enum(["changes", "all"]).optional(),
  /** OA-42 — one of the platform action families, by its prefix. */
  actionPrefix: z.enum(PLATFORM_ADMIN_AUDIT_ACTION_PREFIXES).optional(),
});

/**
 * OA-15 — THE EXPORT'S QUERY IS THE LIST'S QUERY. Same filters, same
 * validation, same `where`; only the page size differs. `cursor` continues a
 * file that reached the per-request row limit.
 */
const ExportQuerySchema = ListQuerySchema.omit({ limit: true });

/** Rows one export request returns at most; the response says when it stopped here. */
export const ADMIN_AUDIT_EXPORT_MAX_ROWS = 50_000;
const ADMIN_AUDIT_EXPORT_PAGE = 100;
let exportLimits = { maxRows: ADMIN_AUDIT_EXPORT_MAX_ROWS, pageSize: ADMIN_AUDIT_EXPORT_PAGE };
/**
 * Test seam: run the REAL export route with a small row limit and page size,
 * so truncation and continuation are exercised against a database without
 * fifty thousand rows. Call with no argument to restore the production values.
 * Refused outside NODE_ENV=test.
 */
export function __setAdminAuditExportLimitsForTests(limits?: { maxRows: number; pageSize: number }): void {
  if (process.env.NODE_ENV !== "test") throw new Error("__setAdminAuditExportLimitsForTests is test-only");
  exportLimits = limits
    ? { maxRows: Math.max(1, limits.maxRows), pageSize: Math.min(100, Math.max(1, limits.pageSize)) }
    : { maxRows: ADMIN_AUDIT_EXPORT_MAX_ROWS, pageSize: ADMIN_AUDIT_EXPORT_PAGE };
}
export const ADMIN_AUDIT_EXPORT_HEADERS = {
  rows: "x-proovra-export-rows",
  truncated: "x-proovra-export-truncated",
  nextCursor: "x-proovra-export-next-cursor",
} as const;

/**
 * OA-15 — walk a keyset-ordered source one bounded page at a time, up to
 * `maxRows`. Returns every row once, in the source's order, and says whether
 * anything was left past the limit and the cursor that continues from the last
 * row returned. Pure over `fetchPage`, so the limit behaviour is testable
 * without fifty thousand rows.
 */
export async function collectAuditExportRows<Row extends { id: string }>(input: {
  startCursor: string | null;
  maxRows: number;
  pageSize: number;
  fetchPage: (cursorId: string | null, limit: number) => Promise<Row[]>;
}): Promise<{ rows: Row[]; truncated: boolean; nextCursor: string | null }> {
  const rows: Row[] = [];
  let cursorId = input.startCursor;
  let truncated = false;
  for (;;) {
    const page = await input.fetchPage(cursorId, input.pageSize);
    if (page.length === 0) break;
    const room = input.maxRows - rows.length;
    if (page.length > room) {
      rows.push(...page.slice(0, room));
      truncated = true;
      break;
    }
    rows.push(...page);
    cursorId = page[page.length - 1]!.id;
    if (page.length < input.pageSize) break;
    if (rows.length >= input.maxRows) {
      // Exactly at the limit: is there anything past it?
      truncated = (await input.fetchPage(cursorId, 1)).length > 0;
      break;
    }
  }
  return {
    rows,
    truncated,
    nextCursor: truncated && rows.length > 0 ? rows[rows.length - 1]!.id : null,
  };
}

/** The accounts that hold platform authority now (database role + allow-list). */
async function currentPlatformAdminUserIds(): Promise<string[]> {
  const rows = await prisma.user.findMany({
    where: { platformRole: "admin" },
    select: { id: true },
    take: 500,
  });
  return [...new Set([...rows.map((r) => r.id), ...envPlatformAdminIds()])];
}

type AuditQuery = z.infer<typeof ExportQuerySchema>;
async function auditFiltersFrom(query: AuditQuery) {
  return {
    action: query.action || null,
    category: query.category || null,
    severity: query.severity || null,
    outcome: query.outcome || null,
    source: query.source || null,
    search: query.search || null,
    actorType: query.actorType ?? null,
    actorUserId: query.actorUserId ?? null,
    workspaceId: query.workspaceId ?? null,
    organizationId: query.organizationId ?? null,
    requestId: query.requestId || null,
    occurredFromUtc: query.from ? new Date(query.from) : null,
    occurredUntilUtc: query.until ? new Date(query.until) : null,
    activity: query.activity === "changes" ? ("changes" as const) : null,
    actionPrefix: query.actionPrefix ?? null,
    ...(query.scope === "platform_admin"
      ? { scope: "platform_admin" as const, platformAdminUserIds: await currentPlatformAdminUserIds() }
      : {}),
  };
}

/** The filters an audit row about a read records: names and bounds, never free text. */
function auditFilterSummary(query: AuditQuery) {
  return {
    action: query.action || null,
    category: query.category || null,
    severity: query.severity || null,
    source: query.source || null,
    outcomeFilter: query.outcome || null,
    search: query.search || null,
    actorType: query.actorType ?? null,
    actorUserId: query.actorUserId ?? null,
    workspaceId: query.workspaceId ?? null,
    organizationId: query.organizationId ?? null,
    requestIdFilter: query.requestId || null,
    from: query.from ?? null,
    until: query.until ?? null,
    scope: query.scope ?? "all",
    activity: query.activity ?? "all",
    actionPrefix: query.actionPrefix ?? null,
  };
}

function readUserAgent(req: {
  headers: Record<string, string | string[] | undefined>;
}): string | undefined {
  const value = req.headers["user-agent"];
  return Array.isArray(value) ? value[0] : value;
}

export function csvEscape(value: string | null | undefined): string {
  const safe = value ?? "";
  // PRO-LEAD-03 — THE spreadsheet-formula neutraliser every server CSV uses
  // (B3A-F-006): a tenant-placed `=HYPERLINK(...)` resourceId exports as text.
  const neutral = neutralizeSpreadsheetFormula(safe);
  if (neutral !== safe || /[",\n\r]/.test(safe)) {
    return `"${neutral.replace(/"/g, '""')}"`;
  }
  return safe;
}

function auditAdminAuditAccess(
  req: FastifyRequest,
  params: {
    action: string;
    outcome?: "success" | "failure" | "blocked";
    severity?: "info" | "warning" | "critical";
    metadata?: Record<string, unknown>;
  }
): void {
  const outcome =
    params.outcome === "failure" ? "error" : params.outcome === "blocked" ? "denied" : "success";
  void emitPlatformAudit({
    action: params.action,
    outcome,
    denialReason: outcome === "denied" ? params.action : null,
    sourceApp: "API",
    actorUserId: req.user?.sub ?? null,
    resourceType: "admin_audit",
    resourceId: null,
    correlationId: req.id,
    metadata: {
      ...(params.metadata ?? {}),
      severity: params.severity ?? "info",
      ipAddress: (req as { ip?: string }).ip,
      userAgent: readUserAgent(req),
    },
  }).catch(() => null);
}

/** OA-15 — the same record, awaited: the caller decides what a failure means. */
async function recordAdminAuditAccess(
  req: FastifyRequest,
  params: {
    action: string;
    outcome?: "success" | "failure" | "blocked";
    severity?: "info" | "warning" | "critical";
    metadata?: Record<string, unknown>;
  }
): Promise<void> {
  const outcome =
    params.outcome === "failure" ? "error" : params.outcome === "blocked" ? "denied" : "success";
  await emitPlatformAudit({
    action: params.action,
    outcome,
    denialReason: outcome === "denied" ? params.action : null,
    sourceApp: "API",
    actorUserId: req.user?.sub ?? null,
    actorAuthority: "PLATFORM_ADMIN",
    resourceType: "admin_audit",
    resourceId: null,
    correlationId: req.id,
    metadata: {
      ...(params.metadata ?? {}),
      severity: params.severity ?? "info",
      ipAddress: (req as { ip?: string }).ip,
      userAgent: readUserAgent(req),
    },
  });
}

/**
 * OA-15 — the exported columns: what the Admin activity list shows for a row,
 * plus the chain fields that make the file checkable. Free-form `metadata` and
 * the client string are NOT exported (the list withholds them too).
 */
export const ADMIN_AUDIT_EXPORT_COLUMNS = [
  "createdAt",
  "id",
  "action",
  "category",
  "severity",
  "source",
  "outcome",
  "actorType",
  "actorDisplay",
  "actorAuthority",
  "userId",
  "organizationId",
  "workspaceId",
  "resourceType",
  "resourceId",
  "targetDisplay",
  "previousState",
  "requestedState",
  "resultingState",
  "reasonCode",
  "requestId",
  "ipAddress",
  "anchoredAt",
  "hash",
] as const;

function exportCell(
  item: Record<string, unknown>,
  column: (typeof ADMIN_AUDIT_EXPORT_COLUMNS)[number],
): string | null {
  const value = item[column];
  if (value === null || value === undefined) return null;
  return typeof value === "string" ? value : String(value);
}

/**
 * The truthful default source for a manual entry made through the API.
 *
 * Exported so the test that proves it asserts the same constant the route
 * uses, rather than a string the test author remembered.
 */
export const ADMIN_MANUAL_AUDIT_API_SOURCE = "admin_api";

export async function adminAuditRoutes(app: FastifyInstance) {
  app.post(
    "/v1/admin/audit-log",
    {
      preHandler: requirePlatformAdmin,
      bodyLimit: 12_288,
    },
    async (req, reply) => {
      const parsed = PostBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send(
          createErrorResponse(ErrorCode.VALIDATION_ERROR, req.id, {
            reason: parsed.error.message,
          })
        );
      }

      const rate = await enforceRateLimit({
        key: `ratelimit:admin_audit_post:${req.user!.sub}`,
        max: 120,
        windowSec: 60,
      });

      if (!rate.allowed) {
        return reply.code(429).send(
          createErrorResponse(
            ErrorCode.RATE_LIMIT_EXCEEDED,
            req.id,
            undefined,
            "Too many audit log requests"
          )
        );
      }

      const userId = req.user!.sub;
      // PHASE 13 §1 (NEW-022) — FORENSIC_METADATA: record the SAME resolved
      // client identity the security bounds use, not the leftmost (forgeable)
      // forwarded entry, so the audit trail cannot be poisoned with a
      // caller-chosen address.
      const ip = trustedClientIp(req) ?? undefined;

      try {
        // §2 — the ONE sanctioned passthrough (admin manual audit entry with a
        // caller-chosen category); routed through the canonical audit authority,
        // never the low-level writer directly.
        await emitAdminManualAudit({
          userId,
          action: parsed.data.action,
          category: parsed.data.category ?? null,
          severity: parsed.data.severity ?? "info",
          /*
           * ADM-P2-007 / OWN-5 — "admin_console" was a false statement.
           *
           * This endpoint has no console control and never had one: a
           * repository-wide consumer scan finds no caller in the web app, the
           * mobile app, the worker or the e2e suites. The Admin activity page
           * reads the listing, the export and the verify legs, and writes
           * nothing. So every row this route stored claimed to have come from a
           * surface that cannot produce it — a defect in the record an auditor
           * reads, not merely in a label.
           *
           * OWN-5 keeps the endpoint API-only, so the default names what
           * actually happened. A caller that supplies its own source still
           * has it recorded as `requestedSource` DATA by the canonical facade,
           * never as authority.
           */
          source: parsed.data.source ?? ADMIN_MANUAL_AUDIT_API_SOURCE,
          outcome: parsed.data.outcome ?? "success",
          resourceType: parsed.data.resourceType ?? null,
          resourceId: parsed.data.resourceId ?? null,
          requestId: parsed.data.requestId ?? req.id,
          metadata: parsed.data.metadata ?? {},
          ipAddress: ip,
          userAgent: readUserAgent(req),
        });
      } catch (err: unknown) {
        // §3 — hardened manual-audit validation (invalid action shape).
        if (err instanceof Error && (err as { code?: string }).code === "INVALID_ADMIN_MANUAL_AUDIT") {
          return reply.code(400).send(
            createErrorResponse(ErrorCode.INVALID_REQUEST, req.id, { reason: "invalid_action" }, "Invalid manual audit action"),
          );
        }
        if (err instanceof Error && err.message === "METADATA_TOO_LARGE") {
          return reply.code(400).send(
            createErrorResponse(
              ErrorCode.INVALID_REQUEST,
              req.id,
              { reason: "metadata exceeds maximum size" },
              "Metadata too large"
            )
          );
        }

        if (err instanceof Error && err.message === "METADATA_DEPTH_EXCEEDED") {
          return reply.code(400).send(
            createErrorResponse(
              ErrorCode.INVALID_REQUEST,
              req.id,
              { reason: "metadata nesting exceeds maximum depth" },
              "Metadata too deeply nested"
            )
          );
        }

        throw err;
      }

      return reply.code(201).send({ ok: true });
    }
  );

  app.get(
    "/v1/admin/audit-log",
    { preHandler: requirePlatformAdmin },
    async (req, reply) => {
      const rate = await enforceRateLimit({
        key: `ratelimit:admin_audit_list:${req.user!.sub}`,
        max: 120,
        windowSec: 60,
      });

      if (!rate.allowed) {
        return reply.code(429).send(
          createErrorResponse(
            ErrorCode.RATE_LIMIT_EXCEEDED,
            req.id,
            undefined,
            "Too many audit log requests"
          )
        );
      }

      const parsedQuery = ListQuerySchema.safeParse(req.query ?? {});
      if (!parsedQuery.success) {
        return reply.code(400).send(
          createErrorResponse(ErrorCode.VALIDATION_ERROR, req.id, {
            reason: parsedQuery.error.message,
          })
        );
      }
      const query = parsedQuery.data;
      const limit = query.limit;
      const cursorId = query.cursor || null;

      // Item L (additive) — optional list filters. `action`, `category`, and
      // `severity` are pushed into the tamper-evident query via
      // listAdminAuditLogs (backward compatible — omitted → no filter). The
      // `source` column is not a listAdminAuditLogs parameter, so it is
      // applied here as a bounded, exact-match post-filter over the returned
      // page. The verify + pagination paths are untouched.
      const sourceFilter =
        typeof query.source === "string" && query.source.trim().length > 0
          ? query.source.trim()
          : null;

      const filters = await auditFiltersFrom(query);

      const { items: rawItems, hiddenReadCount } = await listAdminAuditLogs({
        limit,
        cursorId,
        ...filters,
        // The first page says how many read records the default view hides.
        countHiddenReads: cursorId === null,
      });

      const items = sourceFilter
        ? rawItems.filter((item) => item.source === sourceFilter)
        : rawItems;

      // Whether another page exists is ASKED of the chain, not inferred from
      // a full page: one row past the last one shown, under the same filters.
      // The cursor is the row id — the SAME cursor the list has always
      // accepted — so an existing caller that passes `cursor=` keeps working
      // and now also learns when to stop.
      const last = rawItems[rawItems.length - 1];
      const hasMore =
        rawItems.length >= limit && last
          ? (
              await listAdminAuditLogs({
                limit: 1,
                cursorId: last.id,
                ...filters,
              })
            ).items.length > 0
          : false;
      const nextCursor = hasMore && last ? last.id : null;

      auditAdminAuditAccess(req, {
        action: "admin.audit_log_list_view",
        outcome: "success",
        metadata: {
          limit,
          cursorId,
          action: query.action ?? null,
          category: query.category ?? null,
          severity: query.severity ?? null,
          source: sourceFilter,
          outcomeFilter: query.outcome ?? null,
          search: query.search ?? null,
          scope: query.scope ?? "all",
          activity: query.activity ?? "all",
          actionPrefix: query.actionPrefix ?? null,
          resultCount: items.length,
        },
      });

      return reply.code(200).send({
        items,
        nextCursor,
        hasMore,
        // OA-42 — with activity=changes, on the first page: the number of
        // view / list / search records the same filters hold and this view
        // leaves out. null when not applicable (or on a later page).
        hiddenReadCount: hiddenReadCount ?? null,
      });
    }
  );

  app.get(
    "/v1/admin/audit-log/export",
    { preHandler: requirePlatformAdmin },
    async (req, reply) => {
      // PHASE 12 VERTICAL A (2026-07-30) — the export was the ONLY read on
      // this router without a rate limit, while it is the most expensive one
      // (full row projection + CSV serialization). A compromised platform-
      // admin session could stream the whole audit chain unthrottled. Bounded
      // at a lower ceiling than the list read for the same reason.
      const rate = await enforceRateLimit({
        key: `ratelimit:admin_audit_export:${req.user!.sub}`,
        max: 20,
        windowSec: 60,
      });

      if (!rate.allowed) {
        auditAdminAuditAccess(req, {
          action: "admin.audit_log_export",
          outcome: "blocked",
          severity: "warning",
          metadata: { reason: "rate_limited" },
        });
        return reply.code(429).send(
          createErrorResponse(
            ErrorCode.RATE_LIMIT_EXCEEDED,
            req.id,
            undefined,
            "Too many export requests"
          )
        );
      }

      /*
       * OA-15 — THE EXPORT IS THE FILTERED LOG, NOT ITS FIRST HUNDRED ROWS.
       *
       * It used to read one page of 100 with six of the list's thirteen
       * filters and say nothing about either. It now:
       *   - validates and applies the SAME query as the list (ExportQuerySchema);
       *   - walks the chain by keyset — (createdAt, id) descending, the list's
       *     own order — one bounded page at a time, so a row is never repeated
       *     or skipped and rows appended while it runs (this export's own audit
       *     row included) are newer than where it started and never enter it;
       *   - stops at ADMIN_AUDIT_EXPORT_MAX_ROWS per request and SAYS SO, with
       *     the cursor that continues the file, in response headers;
       *   - records the export in the audit trail BEFORE any row leaves, and
       *     refuses to export if that record cannot be written.
       */
      const parsedQuery = ExportQuerySchema.safeParse(req.query ?? {});
      if (!parsedQuery.success) {
        return reply.code(400).send(
          createErrorResponse(ErrorCode.VALIDATION_ERROR, req.id, {
            reason: parsedQuery.error.message,
          })
        );
      }
      const query = parsedQuery.data;
      const filters = await auditFiltersFrom(query);

      const { rows, truncated, nextCursor } = await collectAuditExportRows({
        startCursor: query.cursor || null,
        maxRows: exportLimits.maxRows,
        pageSize: exportLimits.pageSize,
        fetchPage: async (cursorId, limit) =>
          (await listAdminAuditLogs({ limit, cursorId, ...filters })).items,
      });

      // The record of the export is REQUIRED, not best-effort: audit data does
      // not leave without it. It names the filters and the count — never a row.
      try {
        await recordAdminAuditAccess(req, {
          action: "admin.audit_log_export",
          outcome: "success",
          metadata: {
            ...auditFilterSummary(query),
            continuedFromCursor: query.cursor || null,
            resultCount: rows.length,
            truncated,
            rowLimit: exportLimits.maxRows,
          },
        });
      } catch (err) {
        req.log.error({ err }, "admin.audit_log_export_audit_write_failed");
        return reply.code(503).send(
          createErrorResponse(
            ErrorCode.INTERNAL_SERVER_ERROR,
            req.id,
            { reason: "AUDIT_RECORD_UNAVAILABLE" },
            "The export was not produced because its audit record could not be written. Try again."
          )
        );
      }

      const lines = [
        ADMIN_AUDIT_EXPORT_COLUMNS.join(","),
        ...rows.map((item) =>
          ADMIN_AUDIT_EXPORT_COLUMNS.map((column) => csvEscape(exportCell(item, column))).join(",")
        ),
      ];

      return reply
        .header("content-type", "text/csv; charset=utf-8")
        .header(
          "content-disposition",
          `attachment; filename="admin-audit-export.csv"`
        )
        .header(ADMIN_AUDIT_EXPORT_HEADERS.rows, String(rows.length))
        .header(ADMIN_AUDIT_EXPORT_HEADERS.truncated, truncated ? "true" : "false")
        .header(ADMIN_AUDIT_EXPORT_HEADERS.nextCursor, nextCursor ?? "")
        .send(lines.join("\r\n"));
    }
  );

  app.get(
    "/v1/admin/audit-log/verify",
    { preHandler: requirePlatformAdmin },
    async (req, reply) => {
      const rate = await enforceRateLimit({
        key: `ratelimit:admin_audit_verify:${req.user!.sub}`,
        max: 60,
        windowSec: 60,
      });

      if (!rate.allowed) {
        return reply.code(429).send(
          createErrorResponse(
            ErrorCode.RATE_LIMIT_EXCEEDED,
            req.id,
            undefined,
            "Too many verify requests"
          )
        );
      }

      const query = req.query as { limit?: string };
      const limitRaw = query.limit ? Number.parseInt(query.limit, 10) : NaN;
      const tailLimit =
        Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : null;

      // W4 (PRA-B-08) — the console's check is RECORDED with its coverage. A
      // tail check (?limit=N, what the console sends) is PARTIAL: it can find
      // a break, and it can never make the audit-chain rule report the whole
      // chain valid. Without a limit the whole chain is walked in pages and
      // recorded FULL. Both verify up to the head read at the start.
      const result = await verifyAdminAuditChainRecorded(prisma, {
        tailLimit: tailLimit != null ? Math.min(tailLimit, ADMIN_AUDIT_VERIFY_TAIL_MAX) : null,
        requestedByUserId: req.user!.sub,
      });

      auditAdminAuditAccess(req, {
        action: "admin.audit_log_verify",
        outcome: result.valid ? "success" : "failure",
        severity: result.valid ? "info" : "warning",
        metadata: {
          tailLimit,
          valid: result.valid,
          coverage: result.coverage,
          verificationId: result.verificationId,
          ...(result.valid ? {} : { brokenAt: result.brokenAt, breakPosition: result.breakPosition }),
          ...(result.valid && result.partial ? { partial: true } : {}),
          ...(result.valid ? { verifiedCount: result.verifiedCount } : {}),
        },
      });

      return reply.code(200).send(result);
    }
  );
}