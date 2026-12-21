"use client";
import { useBusinessCopy as useExpansionCopy } from "../../lib/business-copy/use-business-copy";
/**
 * PRO-T2-05 — what an organization's policies mean for the person accepting
 * its invitation, stated BEFORE acceptance (both acceptance surfaces render
 * this one component).
 *
 * The facts come from POST /v1/org-invites/lookup (`context.policy`). An API
 * that predates the field sends none, and this renders nothing — never a
 * guess. Accepting with an existing account never converts it and never takes
 * its Personal Space or personal billing away (DEC-07): the restrictions an
 * organization sets apply to accounts it created itself.
 */
import type { OrganizationInvitationPolicyFacts } from "@proovra/shared";

export function OrgInvitationPolicyNotice({
  policy,
}: {
  policy: OrganizationInvitationPolicyFacts | undefined | null;
}) {
  const expansionCopy = useExpansionCopy();
  if (!policy) return null;
  const text = { fontSize: 13, opacity: 0.85, margin: 0 } as const;
  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} data-invite-policy style={{ display: "grid", gap: 4 }}>
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={text} data-invite-policy-account>{expansionCopy.text("Your own account stays yours: accepting does not convert it, and your Personal Space, personal billing and personal data export are not affected.")}</p>
      {expansionCopy.text(policy.ssoRequired ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={text} data-invite-policy-sso>{expansionCopy.text("This organization requires signing in through its identity provider to open its workspaces.")}</p>
      ) : null)}
      {expansionCopy.text(policy.noPersonalSpace || policy.managedIdentityRequired ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={text} data-invite-policy-managed>{expansionCopy.text("This organization manages the accounts it creates itself")}{expansionCopy.text(policy.noPersonalSpace ? " and does not give those accounts a Personal Space" : "")}{expansionCopy.text(". That does not apply to an account you opened yourself.")}</p>
      ) : null)}
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={text} data-invite-policy-admin>{expansionCopy.text("Organization administrators can suspend or end your access to the organization and its workspaces.")}</p>
    </div>
  );
}
