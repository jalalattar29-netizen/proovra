"use client";

import { useEffect, useState } from "react";

import { apiFetch } from "../api";
import { isCopilotState, type CopilotState } from "./aiAssistanceView";

/**
 * Round 2 (2026-11-25, T-091) — whether each copilot may run for the viewer in
 * this workspace, read from the member-safe AI status
 * (`GET /v1/workspaces/ai-assistance-status`, `copilots`). The server evaluates
 * it with the same function the copilot routes apply (master switch, feature
 * switch, allowed roles, plan). Null until known.
 *
 * Closure 2026-11-29 (RP-16) — a failed read is "unknown", not "available": the
 * hook answers { unknown: true } and the panel says the policy could not be
 * checked instead of offering a copilot the route may refuse.
 *
 * Team review experience (2026-12-01) — the additive `copilotStates` says WHY a
 * copilot is off (turned off for the workspace, AI off, not in the plan, role,
 * provider unavailable). An older API omits it: `states` is then absent and the
 * panel falls back to a generic "not turned on".
 */
export type CopilotAvailability = {
  reviewer: boolean;
  case: boolean;
  unknown?: boolean;
  states?: { reviewer?: CopilotState; case?: CopilotState };
};

export function useCopilotAvailability(teamId: string | null | undefined): CopilotAvailability | null {
  const [value, setValue] = useState<CopilotAvailability | null>(null);
  useEffect(() => {
    if (!teamId) return;
    let live = true;
    void apiFetch(`/v1/workspaces/ai-assistance-status?teamId=${encodeURIComponent(teamId)}`)
      .then((res) => {
        const body = res as {
          copilots?: Partial<CopilotAvailability>;
          copilotStates?: { reviewer?: unknown; case?: unknown };
        } | null;
        const c = body?.copilots;
        if (!live) return;
        if (c && typeof c.reviewer === "boolean" && typeof c.case === "boolean") {
          const s = body?.copilotStates;
          const states =
            s && (isCopilotState(s.reviewer) || isCopilotState(s.case))
              ? {
                  ...(isCopilotState(s.reviewer) ? { reviewer: s.reviewer } : {}),
                  ...(isCopilotState(s.case) ? { case: s.case } : {}),
                }
              : undefined;
          setValue({ reviewer: c.reviewer, case: c.case, ...(states ? { states } : {}) });
        } else {
          setValue({ reviewer: false, case: false, unknown: true });
        }
      })
      .catch(() => {
        if (live) setValue({ reviewer: false, case: false, unknown: true });
      });
    return () => {
      live = false;
    };
  }, [teamId]);
  return value;
}
