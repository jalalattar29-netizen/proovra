/**
 * Closure 2026-11-29 (UX-12) — the ONE Team workspace an ordinary member works
 * in, resolved automatically when nothing else selects a context.
 *
 * Product contract (docs/architecture/proovra-domain-model.md §1, R1; and
 * docs/review/team-closure-2026-11-29/TEAM-CONTEXT-CONTRACT.md): TEAM is a tier
 * of the subscriber's Personal Workspace, which is multi-member. Someone invited
 * into it works in the OWNER's Personal Workspace (`type: "PERSONAL"`,
 * `shared: true`); their own Personal Space still exists.
 *
 * When the account pointer is empty or no longer usable, the context used to
 * fall back to the caller's OWN Personal Space every time. For a member whose
 * own plan has no Team review tools, that put them in a FREE space where every
 * Review page reads as an upgrade prompt, although exactly one workspace they
 * belong to has them. This resolver returns that workspace, and only when the
 * answer is unambiguous:
 *   - the caller's own account plan does NOT include Team review (TEAM or
 *     ENTERPRISE): someone with their own Team plan keeps their own space;
 *   - exactly ONE other person's Personal Workspace holds an ACTIVE membership
 *     the caller may enter (same member-access authority as the switch route)
 *     AND has an effective plan with Team review.
 * Two or more candidates → null (no guessing: the switcher stays the choice).
 * ORGANIZATION / OWNED workspaces are never auto-selected here.
 *
 * Nothing is weakened: the chosen workspace passes the same membership checks
 * as a manual switch, the envelope is built by the normal selection path, and
 * every API route still authorises each request against it.
 */
import { prisma } from "../../db.js";
import { evaluateMemberAccess } from "../identity/access-policy.service.js";

const TEAM_REVIEW_PLANS = new Set(["TEAM", "ENTERPRISE"]);

type PlanResolver = (userId: string) => Promise<string | null>;

async function defaultPlanOf(userId: string): Promise<string | null> {
  const { resolveCommercialPlan } = await import("../billing/commercial-context.service.js");
  const r = await resolveCommercialPlan({ type: "PERSONAL_ACCOUNT", userId });
  return r.plan ? String(r.plan) : null;
}

export async function resolveSoleEntitledSharedTeamWorkspace(input: {
  userId: string;
  personalTeamId: string | null;
  /** The caller's membership-level denial test (SELECTED_CONTEXT_MEMBERSHIP_DENIALS). */
  isDenial: (reason: string) => boolean;
  planOf?: PlanResolver;
}): Promise<string | null> {
  const planOf = input.planOf ?? defaultPlanOf;
  const isDenial = input.isDenial;
  const own = await planOf(input.userId);
  if (own && TEAM_REVIEW_PLANS.has(own)) return null;
  const rows = await prisma.teamMember.findMany({
    where: {
      userId: input.userId,
      status: "ACTIVE",
      ...(input.personalTeamId ? { teamId: { not: input.personalTeamId } } : {}),
      team: { isPersonal: true, ownerUserId: { not: input.userId } },
    },
    select: { teamId: true, accessExpiresAtUtc: true, team: { select: { ownerUserId: true } } },
    take: 10,
  });
  const now = Date.now();
  const eligible: string[] = [];
  for (const r of rows) {
    if (r.accessExpiresAtUtc && r.accessExpiresAtUtc.getTime() <= now) continue;
    const access = await evaluateMemberAccess({ teamId: r.teamId, userId: input.userId, permission: "evidence.read" });
    if (!access.allowed && isDenial(String(access.reason))) continue;
    const ownerPlan = await planOf(r.team.ownerUserId);
    if (!ownerPlan || !TEAM_REVIEW_PLANS.has(ownerPlan)) continue;
    eligible.push(r.teamId);
    if (eligible.length > 1) return null;
  }
  return eligible.length === 1 ? eligible[0]! : null;
}
