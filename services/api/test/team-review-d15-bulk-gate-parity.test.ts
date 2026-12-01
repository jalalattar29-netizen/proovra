/**
 * Team review closure (D-15) — the web's bulk eligibility flag and the server's
 * BULK_REVIEW_OPERATIONS gate cannot diverge, for any catalog plan, any
 * Enterprise contract variant, any workspace kind and any role.
 *
 * The web shows the bulk bar when
 *     planFeatures.reviewQueuesIncluded  (= REVIEW_TASKS_AND_QUEUES)
 *  && capabilities.BULK_ACTIONS          (= resolveCapabilities with
 *                                           reviewerOperationsIncluded = REVIEW_ASSIGNMENTS)
 * (apps/web/components/reviewer-experience/ReviewInbox.tsx). The server runs
 *     BULK_REVIEW_OPERATIONS (commercial ladder)
 *  && evidence_request.review (requireReviewerCapable)
 *  && OWNER/ADMIN ∧ review.escalate (holdsReviewBulkAuthority)
 * (POST /v1/reviewer-ops/reviews/bulk). Both commercial halves come from ONE
 * function, `resolveEffectiveReviewCapabilities`. This test iterates the
 * catalog itself, so a plan added later is covered without editing it.
 */
import { roleHasPermission } from "@proovra/shared";
import { PLAN_CAPABILITIES, type PlanType } from "@proovra/shared-billing";
import { describe, expect, it } from "vitest";

import {
  NO_CONTRACT_LIMITS,
  resolveEffectiveReviewCapabilities,
  type EnterpriseContractLimits,
} from "../src/services/billing/enterprise-contract-limits.js";
import { resolveCapabilities } from "../src/services/platform-context/capability-registry.js";
import { WORKSPACE_ROLES } from "../src/services/platform-context/types.js";

const PLANS = Object.keys(PLAN_CAPABILITIES) as PlanType[];

const CONTRACTS: ReadonlyArray<{
  label: string;
  contract: EnterpriseContractLimits | null;
}> = [
  { label: "no contract", contract: null },
  {
    label: "inactive contract (NO_CONTRACT_LIMITS)",
    contract: NO_CONTRACT_LIMITS,
  },
  {
    label: "active contract, silent",
    contract: { ...NO_CONTRACT_LIMITS, contractGovernsCapability: true },
  },
  {
    label: "active contract, reviewer operations excluded",
    contract: {
      ...NO_CONTRACT_LIMITS,
      contractGovernsCapability: true,
      reviewerOperationsExcluded: true,
    },
  },
  {
    label: "active contract, reviewer operations explicitly included",
    contract: {
      ...NO_CONTRACT_LIMITS,
      contractGovernsCapability: true,
      reviewerOperationsExcluded: false,
    },
  },
];

const KINDS = ["PERSONAL", "OWNED", "ORGANIZATION"] as const;

/** The server's role half, from the same role-permission catalog the authorized context is minted from. */
function serverRoleAllowsBulk(role: string): boolean {
  return (
    roleHasPermission(role as never, "evidence_request.review" as never) &&
    (role === "OWNER" || role === "ADMIN") &&
    roleHasPermission(role as never, "review.escalate" as never)
  );
}

describe("D-15 — bulk gate parity: web flag ≡ server gate", () => {
  it("the catalog has the plans this test is about (guards against an empty iteration)", () => {
    expect(PLANS).toEqual(
      expect.arrayContaining(["FREE", "PAYG", "PRO", "TEAM", "ENTERPRISE"]),
    );
  });

  for (const plan of PLANS) {
    for (const { label, contract } of CONTRACTS) {
      it(`${plan} × ${label}: queues ≡ assignments ≡ bulk ≡ escalation (commercial half)`, () => {
        const caps = resolveEffectiveReviewCapabilities({ plan, contract });
        expect(caps.REVIEW_TASKS_AND_QUEUES).toBe(caps.BULK_REVIEW_OPERATIONS);
        expect(caps.REVIEW_ASSIGNMENTS).toBe(caps.BULK_REVIEW_OPERATIONS);
        expect(caps.REVIEW_ESCALATION).toBe(caps.BULK_REVIEW_OPERATIONS);
      });

      it(`${plan} × ${label}: for every kind and role, the web bulk flag equals the server gate`, () => {
        const caps = resolveEffectiveReviewCapabilities({ plan, contract });
        for (const kind of KINDS) {
          for (const collaborationIncluded of [true, false]) {
            for (const role of WORKSPACE_ROLES) {
              const map = resolveCapabilities({
                scope: kind === "PERSONAL" ? "PERSONAL" : "TEAM",
                workspaceKind: kind,
                role,
                plan: plan as never,
                isPlatformAdmin: false,
                // Not an input of BULK_ACTIONS; both values are checked so it cannot become one unnoticed.
                collaborationIncluded,
                // platform-context.service: workspaceIncludesReviewerOperations = effective REVIEW_ASSIGNMENTS.
                reviewerOperationsIncluded: caps.REVIEW_ASSIGNMENTS,
              } as never);
              const webBulk =
                caps.REVIEW_TASKS_AND_QUEUES && map.BULK_ACTIONS === true;
              const serverBulk =
                caps.BULK_REVIEW_OPERATIONS && serverRoleAllowsBulk(role);
              expect({
                plan,
                contract: label,
                kind,
                collaborationIncluded,
                role,
                webBulk,
              }).toEqual({
                plan,
                contract: label,
                kind,
                collaborationIncluded,
                role,
                webBulk: serverBulk,
              });
            }
          }
        }
      });
    }
  }

  it("the catalog keeps reviewer operations and review queues together on every plan", () => {
    for (const plan of PLANS) {
      const c = PLAN_CAPABILITIES[plan];
      expect({ plan, ops: c.reviewerOperationsIncluded }).toEqual({
        plan,
        ops: c.reviewQueuesIncluded,
      });
    }
  });
});
