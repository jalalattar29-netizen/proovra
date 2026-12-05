"use client";

/**
 * OA-33 — INVITATIONS: WHO MANAGES THEM, STATED; NOTHING CALLED.
 *
 * =============================================================================
 * WHAT WAS HERE
 * =============================================================================
 * A list of an organization's pending invitations with Resend and Revoke. It
 * read and wrote through the ORGANIZATION'S OWN routes:
 *
 *     GET    /v1/orgs/:id/invites
 *     POST   /v1/orgs/:id/invites/:inviteId/resend
 *     DELETE /v1/orgs/:id/invites/:inviteId
 *
 * Those routes authorize on organization membership at ORG_ADMIN or above
 * (`checkOrgAccess`, organizations.routes.ts). A platform operator is not a
 * member of a customer's organization — deliberately — so for the only person
 * who can open this page, every one of those calls was refused, and the section
 * ended in its own "access denied" card. It could never work.
 *
 * =============================================================================
 * WHAT IS HERE NOW
 * =============================================================================
 * The truth about scope, and the two things an operator CAN do, each through a
 * capability the platform already has:
 *
 *   1. The FIRST OWNER'S invitation is a platform matter (provisioning created
 *      it). Its state is on the customer record, and "reissue owner invitation"
 *      there is a platform-gated, step-up-protected action
 *      (POST /v1/admin/orgs/:id/owner-invite/reissue).
 *   2. Everything else — inviting, resending to and revoking members — belongs
 *      to the organization's own owner and admins, in their organization
 *      administration. The operator is told where that is; they are not given
 *      a way around it.
 *
 * NO platform route for a customer's member invitations is added. Giving a
 * platform operator the power to invite people into, or remove invitations
 * from, any customer's organization is a new tenant power, not a repair, and
 * the remediation brief rules it out. If a customer asks PROOVRA to act inside
 * their organization, that is what customer-approved support access is for.
 *
 * This component makes NO request.
 */

import Link from "next/link";

import { Card } from "../../../../../components/ui/Card";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Where the organization's own people manage invitations. Shown as text, not
 * as a link: the operator is not a member and the page would refuse them.
 */
export function organizationMembersAdminPath(organizationId: string): string {
  return `/organizations/${organizationId}/admin/members`;
}

export function InvitationGovernanceSection({
  organizationId,
}: {
  organizationId: string;
  /**
   * Kept so the page's call site is unchanged. This section no longer edits
   * the target organization: it has no input of its own.
   */
  onOrganizationIdChange?: (next: string) => void;
}) {
  const trimmed = organizationId.trim();
  const hasTarget = UUID_RE.test(trimmed);

  return (
    <Card data-testid="invite-governance-scope">
      <div style={{ display: "grid", gap: 14, fontSize: 13.5, lineHeight: 1.6 }}>
        <p style={{ margin: 0 }} data-testid="invite-governance-scope-statement">
          <strong>Member invitations belong to the organization, not to the platform.</strong>{" "}
          An organization&apos;s owner and admins invite people, resend invitations and revoke
          them from their own organization administration. A platform operator is not a member
          of a customer&apos;s organization, so this console does not list, resend or revoke a
          customer&apos;s member invitations.
        </p>

        <div>
          <div style={{ fontWeight: 650, marginBottom: 4 }}>What you can do from the platform</div>
          <ul style={{ margin: 0, paddingInlineStart: 18, display: "grid", gap: 6 }}>
            <li data-testid="invite-governance-owner-invite">
              <strong>The first owner&apos;s invitation.</strong> Provisioning creates it, so it is
              a platform matter. Its state (sent to whom, when it expires) is on the customer
              record, and you can reissue it there if it expired or never arrived — a
              verified, audited action.{" "}
              {hasTarget ? (
                <Link
                  href={`/admin/customers/${encodeURIComponent(trimmed)}`}
                  data-testid="invite-governance-open-customer"
                >
                  Open this customer&apos;s record
                </Link>
              ) : (
                <Link href="/admin/customers" data-testid="invite-governance-open-customers">
                  Find the customer in Enterprise customers
                </Link>
              )}
              .
            </li>
            <li data-testid="invite-governance-support-access">
              <strong>Acting inside the organization at the customer&apos;s request.</strong> That
              needs the customer&apos;s own approval.{" "}
              <Link href="/admin/support-access">Support access</Link> is the workflow for it.
            </li>
          </ul>
        </div>

        <div>
          <div style={{ fontWeight: 650, marginBottom: 4 }}>What the customer does themselves</div>
          <p style={{ margin: 0 }} data-testid="invite-governance-customer-workflow">
            Inviting members, resending an invitation and revoking one are done by the
            organization&apos;s owner or an admin, signed in to their own account, under{" "}
            <strong>Organization administration → Members</strong>
            {hasTarget ? (
              <>
                {" "}
                (
                <code data-testid="invite-governance-members-path">
                  {organizationMembersAdminPath(trimmed)}
                </code>
                )
              </>
            ) : null}
            . That page is theirs: it will not open for a platform operator, which is why it is
            written here rather than linked.
          </p>
        </div>

        {hasTarget ? (
          <p className="adm-help" style={{ margin: 0 }} data-testid="invite-governance-target">
            Organization: <code>{trimmed}</code>
          </p>
        ) : (
          <p className="adm-help" style={{ margin: 0 }} data-testid="invite-governance-no-target">
            Provision a customer above, or enter an organization in the grant panel, to get a
            direct link to its record.
          </p>
        )}
      </div>
    </Card>
  );
}
