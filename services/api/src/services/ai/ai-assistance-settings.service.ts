import {
  evaluateWorkspaceAiOperation,
  workspaceIncludesAiCapability,
} from "../billing-enforcement.service.js";
import {
  evaluateWorkspaceAiPolicy,
  isPlatformAiGloballyEnabled,
  resolveWorkspaceAiPolicy,
  type AiPolicyDecision,
} from "./workspace-ai-policy.service.js";
import {
  projectAiAssistance,
  withAllowance,
  type AiAssistanceProjection,
} from "./ai-assistance-projection.js";

/**
 * WHAT A WORKSPACE MEMBER MAY KNOW ABOUT AI, WHATEVER THEIR ROLE.
 *
 * =============================================================================
 * WHY A SECOND, NARROWER READ
 * =============================================================================
 * Settings → AI reads `GET /v1/workspaces/ai-policy`, which requires
 * `intelligence.read`. VIEWER does not hold that permission, so a VIEWER opened
 * the page and got an error — they could not learn whether AI was on in a
 * workspace they are a member of.
 *
 * The obvious fix — grant VIEWER `intelligence.read` — is the wrong one.
 * That permission gates twenty-six endpoints, including
 * `/v1/executive/metrics`, `/v1/intelligence/budgets/spend`,
 * `/v1/intelligence/providers/health` and `/v1/intelligence/quality/reviewers`.
 * Making AI status visible must not hand a read-only member executive
 * analytics, provider budgets and reviewer quality scores.
 *
 * The other obvious fix — lower the existing endpoint's permission — is also
 * wrong. That envelope returns the whole policy row, the capability disclosure
 * with its internal statuses (`DISABLED_BY_PLATFORM_CONFIGURATION`,
 * `NOT_CONFIGURED`), and who last modified the policy. All of that is
 * legitimate for an administrator and none of it is a member's business.
 *
 * So: a separate read that returns the ANSWER without the machinery, gated on
 * `governance.policy.read` — a permission every membership role already holds,
 * which is exactly what it means. The workspace AI policy is a governance
 * policy; being able to read which ones govern you is what that permission is
 * for. No role gains anything it did not already have.
 *
 * =============================================================================
 * WHAT IT NEVER RETURNS
 * =============================================================================
 * No decision code, no capability status enum, no environment variable name, no
 * provider name, no model, no budget or cost figure, no policy version, no
 * `lastModifiedByUserId`, and no policy switch a member cannot act on. The
 * shape below is the whole contract.
 */

/** A capability row, in product language rather than policy keys. */
export type AiAssistanceFeature = {
  /** Stable id for the UI to key on. Not a policy key or an operation label. */
  id: "evidence_assistance" | "reviewer_preparation" | "ai_review";
  label: string;
  description: string;
  /** Effective state — the workspace switch AND platform availability. */
  state: "ENABLED" | "DISABLED" | "UNAVAILABLE" | "NOT_INCLUDED";
};

export type AiAssistanceSettings = AiAssistanceProjection & {
  features: AiAssistanceFeature[];
  /**
   * Round 2 (2026-11-25, T-091) — whether each copilot may run for THIS viewer,
   * from the same evaluator its route applies (master switch, feature switch,
   * allowed roles, plan). The panels read it to say "turned off" up front
   * instead of after a refused run. The routes still decide; this is a mirror.
   */
  copilots: { reviewer: boolean; case: boolean };
  /**
   * Team review experience (2026-12-01) — WHY each copilot is or is not
   * offered, in product states (no decision code, no provider name), so the
   * review card can say "turned off for this workspace" rather than a generic
   * "off". Additive: `copilots` stays the boolean the panels gate on, and is
   * `true` only when the state is ENABLED.
   */
  copilotStates: { reviewer: CopilotState; case: CopilotState };
  /** The fixed data-handling summary the AI Use Policy commits to. */
  processing: {
    mode: "METADATA_FIRST";
    rawEvidenceSentByDefault: false;
    decisions: "ADVISORY_ONLY";
  };
};

/*
 * The three capabilities the product actually advertises, each mapped to the
 * policy switch that governs it.
 *
 * `reviewer_preparation` and `ai_review` are both governed by
 * `evidenceCategorizationEnabled`, because both are delivered by the evidence
 * copilot — it emits `reviewerPreparation` and `missingContext` in the same
 * response. The dedicated reviewer and case copilots are a separate, deeper
 * surface and are not what these marketing capabilities describe.
 */
const FEATURES: ReadonlyArray<{
  id: AiAssistanceFeature["id"];
  label: string;
  description: string;
  switch: "captureAssistanceEnabled" | "evidenceCategorizationEnabled";
}> = [
  {
    id: "evidence_assistance",
    label: "Evidence assistance",
    description: "Guide evidence collection and surface missing context, where enabled.",
    switch: "captureAssistanceEnabled",
  },
  {
    id: "reviewer_preparation",
    label: "Reviewer preparation",
    description:
      "Prepare structured reviewer assistance and surface missing context, where enabled.",
    switch: "evidenceCategorizationEnabled",
  },
  {
    id: "ai_review",
    label: "AI review",
    description: "Spot missing context before submission, where enabled.",
    switch: "evidenceCategorizationEnabled",
  },
];

/**
 * Product state of one copilot for this viewer.
 *
 * - ENABLED — the route would run it (policy allows, provider is ready).
 * - DISABLED_FOR_WORKSPACE — the workspace's copilot switch is off (default).
 * - AI_OFF — the workspace's AI master switch is off.
 * - NOT_INCLUDED_IN_PLAN — the workspace's plan does not include the copilot.
 * - NOT_PERMITTED_FOR_ROLE — the workspace's allowed-roles list excludes the viewer.
 * - PROVIDER_UNAVAILABLE — allowed by policy, but this deployment's AI provider
 *   is not configured or not enabled (the platform check the capability
 *   disclosure applies), so a run would fail.
 */
export type CopilotState =
  | "ENABLED"
  | "DISABLED_FOR_WORKSPACE"
  | "AI_OFF"
  | "NOT_INCLUDED_IN_PLAN"
  | "NOT_PERMITTED_FOR_ROLE"
  | "PROVIDER_UNAVAILABLE";

/**
 * Map an evaluator decision to a copilot product state. The plan is asked
 * first: a plan without the copilot is "not included" whatever the switch
 * says, so nobody is told to ask an owner for something the plan cannot give.
 */
export function copilotStateFor(input: {
  decision: AiPolicyDecision["decision"];
  planIncludesCopilot: boolean;
  providerReady: boolean;
}): CopilotState {
  if (!input.planIncludesCopilot || input.decision === "PLAN_NOT_ENTITLED") {
    return "NOT_INCLUDED_IN_PLAN";
  }
  switch (input.decision) {
    case "ALLOWED":
      return input.providerReady ? "ENABLED" : "PROVIDER_UNAVAILABLE";
    case "WORKSPACE_DISABLED":
      return "AI_OFF";
    case "ROLE_NOT_PERMITTED":
      return "NOT_PERMITTED_FOR_ROLE";
    case "GLOBAL_DISABLED":
    case "PROVIDER_NOT_CONFIGURED":
      return "PROVIDER_UNAVAILABLE";
    default:
      return "DISABLED_FOR_WORKSPACE";
  }
}

/**
 * Resolve the member-safe AI settings view for one workspace.
 *
 * DELIBERATELY SAYS NOTHING ABOUT EDITABILITY.
 *
 * A first version resolved `editable` here by reading the caller's
 * `teamMember` row. The authorization-closure gate flagged it, correctly: a
 * raw membership read inside a service is indistinguishable from an
 * authorization decision taken outside the canonical primitive, and a codebase
 * cannot tell the difference by looking.
 *
 * It was also redundant. Whether this user may change the policy is already a
 * SERVER-PROJECTED fact — `SETTINGS_MANAGE` on the platform-context envelope,
 * granted to exactly the membership that `PUT /v1/workspaces/ai-policy`
 * enforces. The page reads it there. Answering the same question a second way,
 * from a second source, is how two answers start to disagree.
 *
 * So this returns STATE, and authority is resolved where it already was.
 */
export async function buildAiAssistanceSettings(input: {
  teamId: string;
  /**
   * PRO-AI1Z-04 — the VIEWER's canonical role in this workspace, resolved by
   * the route through the authorization primitive. The evaluator's role step
   * needs it: without it every member, owners included, read "your role does
   * not include AI" as soon as the workspace set an allowed-roles list.
   */
  userRole?: string | null;
}): Promise<AiAssistanceSettings> {
  const policy = await resolveWorkspaceAiPolicy(input.teamId);
  // PRO-AI1Z-04 — the allowance is an input too: a plan without AI (or a
  // restricted lifecycle) is NOT_INCLUDED_IN_PLAN, and a spent allowance is
  // not AVAILABLE.
  const allowance = await evaluateWorkspaceAiOperation({ teamId: input.teamId });
  const decision = await evaluateWorkspaceAiPolicy({
    teamId: input.teamId,
    feature: "SUPPORT_CHAT",
    dataClass: "METADATA",
    userRole: input.userRole ?? null,
    planAllowed:
      allowance.denial !== "AI_NOT_INCLUDED" && allowance.denial !== "COMMERCIAL_LIFECYCLE_RESTRICTED",
  });
  const base = withAllowance(projectAiAssistance(decision, policy), allowance.denial);
  const planAllowed =
    allowance.denial !== "AI_NOT_INCLUDED" && allowance.denial !== "COMMERCIAL_LIFECYCLE_RESTRICTED";
  // The copilot provider is ready only when platform AI is on AND keyed: the
  // check the capability disclosure (`globalConfigured`) and the copilot
  // provider itself apply. The evaluator does not impose it on copilots.
  const providerReady = isPlatformAiGloballyEnabled();
  const copilotState = async (feature: "REVIEWER_COPILOT" | "CASE_COPILOT"): Promise<CopilotState> => {
    const d = await evaluateWorkspaceAiPolicy({
      teamId: input.teamId,
      feature,
      dataClass: "METADATA",
      userRole: input.userRole ?? null,
      planAllowed,
    });
    // An allowed decision already proved plan eligibility (the evaluator asks
    // it when the switch is on); otherwise ask the plan once.
    const planIncludesCopilot =
      planAllowed && (d.allowed || (await workspaceIncludesAiCapability(input.teamId, feature)));
    return copilotStateFor({ decision: d.decision, planIncludesCopilot, providerReady });
  };
  const copilotStates = {
    reviewer: await copilotState("REVIEWER_COPILOT"),
    case: await copilotState("CASE_COPILOT"),
  };
  // Never offer a copilot the route would refuse or the provider would fail.
  const copilots = {
    reviewer: copilotStates.reviewer === "ENABLED",
    case: copilotStates.case === "ENABLED",
  };

  const features: AiAssistanceFeature[] = FEATURES.map((f) => {
    // Platform unavailability outranks a workspace switch: a feature that is
    // switched on but cannot run is not "enabled" to the person reading it.
    if (base.status === "NOT_INCLUDED_IN_PLAN") {
      return { id: f.id, label: f.label, description: f.description, state: "NOT_INCLUDED" };
    }
    if (base.status === "TEMPORARILY_UNAVAILABLE") {
      return { id: f.id, label: f.label, description: f.description, state: "UNAVAILABLE" };
    }
    const on = policy.aiEnabled && policy[f.switch] === true;
    return {
      id: f.id,
      label: f.label,
      description: f.description,
      state: on ? "ENABLED" : "DISABLED",
    };
  });

  return {
    ...base,
    features,
    copilots,
    copilotStates,
    processing: {
      mode: "METADATA_FIRST",
      rawEvidenceSentByDefault: false,
      decisions: "ADVISORY_ONLY",
    },
  };
}
