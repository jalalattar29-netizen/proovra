import type { Prisma } from "@prisma/client";
import { prisma } from "./db.js";

type AppendWorkerAnalyticsParams = {
  eventType: string;
  userId?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  severity?: string | null;
  metadata?: Record<string, unknown>;
};

function humanizeEventType(eventType: string): string {
  return eventType
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function classifyEventClass(eventType: string): string {
  if (eventType === "page_view") return "navigation";
  if (eventType === "login_completed" || eventType === "register_completed") {
    return "auth";
  }
  if (eventType === "evidence_created") return "evidence";
  if (eventType === "report_generated") return "report";
  return "custom";
}

function toInputJsonValue(
  value: Record<string, unknown> | undefined
): Prisma.InputJsonValue {
  const normalized = JSON.parse(
    JSON.stringify(value ?? {}, (_key, currentValue) => {
      if (typeof currentValue === "bigint") {
        return currentValue.toString();
      }
      return currentValue;
    })
  ) as Prisma.InputJsonValue;

  return normalized;
}

/**
 * PRA-A-07 — what caused a report generation the worker ran.
 *
 * `person`: a person's request (`requested_by_user_id` set, no machine).
 * `system`: a machine asked (`requested_by_machine_id`, e.g. the completion
 * fan-out `api.evidence-complete` that follows an intake submission), the
 * request has no requester, or the request row is gone. The same predicate
 * the API's account-activity reader uses (`personRequestedReportWhere`).
 */
export function reportGenerationTrigger(
  request: { requestedByUserId: string | null; requestedByMachineId: string | null } | null,
): { trigger: "person" | "system"; requestedByUserId: string | null } {
  if (request && request.requestedByUserId && !request.requestedByMachineId) {
    return { trigger: "person", requestedByUserId: request.requestedByUserId };
  }
  return { trigger: "system", requestedByUserId: null };
}

export async function appendWorkerAnalyticsEvent(
  params: AppendWorkerAnalyticsParams
): Promise<void> {
  const userId = params.userId ?? null;
  const stableActor = userId ?? "anonymous";

  await prisma.analyticsEvent.create({
    data: {
      eventType: params.eventType,
      userId,
      sessionId: `system:${params.eventType}:${stableActor}`,
      visitorId: `system:${stableActor}`,
      path: null,
      referrer: null,
      country: null,
      countryCode: null,
      city: null,
      cityNormalized: null,
      region: null,
      routeType: "api",
      eventClass: classifyEventClass(params.eventType),
      displayLabel: humanizeEventType(params.eventType),
      entityType: params.entityType ?? null,
      entityId: params.entityId ?? null,
      severity: params.severity ?? "info",
      device: "proovra-worker",
      browser: "proovra-worker",
      metadata: toInputJsonValue(params.metadata),
    },
  });
}