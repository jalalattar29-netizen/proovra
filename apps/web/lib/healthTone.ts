/**
 * OA-37 — tone comes from the shared health STATE, never from a label.
 * One mapping from the six shared states to the console's badge tones.
 */
import { healthTone, type HealthSemantic, type HealthTone } from "@proovra/shared";

import type { BadgeTone } from "../components/ui/Badge";
import type { AdmSeverity } from "../components/admin/AdminSurfaces";

const BADGE: Record<HealthTone, BadgeTone> = {
  positive: "verified",
  caution: "pending",
  negative: "risk",
  neutral: "neutral",
};

export function badgeToneForHealth(state: HealthSemantic): BadgeTone {
  return BADGE[healthTone(state)];
}

const SEVERITY: Record<HealthTone, AdmSeverity> = {
  positive: "healthy",
  caution: "warning",
  negative: "critical",
  neutral: "unknown",
};

export function admSeverityForHealth(state: HealthSemantic): AdmSeverity {
  return SEVERITY[healthTone(state)];
}
