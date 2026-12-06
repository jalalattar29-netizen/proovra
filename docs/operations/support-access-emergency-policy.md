# Support access: the emergency start policy

Status: enforced by the API from the post-release remediation W5 (migration
`20281207050000_support_access_emergency_policy`). Source of truth:
`services/api/src/services/identity/support-access-emergency-policy.ts`.

## What support access is

A support grant lets one named PROOVRA staff member see more in two internal
tools: record titles in the internal search and on the evidence operations
roster. It is not a membership, a session in the customer's workspace, or a way
to open, download, change or delete anything.

There are two ways a grant comes to exist:

1. **The customer approves a request** (the default). Staff send a request with
   a scope, a reason and a duration (15 minutes to 8 hours). An owner or
   administrator of that customer approves it in their own session, after a
   step-up. A personal account is approved only by its holder.
2. **The emergency start.** Staff start read-only access WITHOUT the customer,
   for the case where no owner or administrator can be reached (for example an
   outage of the customer's identity provider). It is always labelled
   "Emergency start, no customer approval" and is never shown as an approval.

## Who may use the emergency start

- Platform staff only: the stored platform role (never a token claim), a session
  that verified a second factor in the last 30 minutes, and the
  `identity.org_policy.manage` capability in the operator's own workspace.
  Anyone else gets a flat 404.
- A step-up taken **for this action and this organization**: the challenge is
  bound to resource kind `support_access_emergency_start` and the target
  organization id. It is single use, bound to the session, and at most five
  minutes old. A step-up taken for another organization or another action is
  refused.
- A reason (8+ characters) and a separate reason why no customer approver could
  be reached (8+ characters). Both are recorded and shown to the customer.
- Never for a personal (self-owned) account: only the account holder can allow
  support access there.

## The limits

| Rule | Value |
|---|---|
| Access level | Read-only. Elevated access is refused. |
| Duration | 2 hours by default; 15 minutes to 4 hours. |
| What it discloses | Record titles. A record owner's email address is never shown under an emergency grant (it is shown only under a grant the customer approved). |
| Live emergency grants per customer | 1 |
| Live emergency grants per operator | 2 |
| Emergency starts per customer per 24 hours | 3 |
| Emergency starts per operator per 24 hours | 3 |
| Cool-down | 24 hours after the customer revoked any support grant or denied a request |

The counts are read from the stored grants (`support_access_grants`) inside the
start's own transaction, under a transaction-scoped advisory lock. They are not
in-memory counters: a restart or a second API replica does not reset them, and
two simultaneous starts cannot both pass a limit of one.

Refusals the console shows: `SUPPORT_ACCESS_EMERGENCY_ORGANIZATION_LIMIT`,
`SUPPORT_ACCESS_EMERGENCY_OPERATOR_LIMIT`, `SUPPORT_ACCESS_EMERGENCY_RATE_LIMITED`
(429), `SUPPORT_ACCESS_EMERGENCY_COOLDOWN`.

## The cool-down and the co-signature (escalation)

A customer who revokes support access or denies a request has said no. For the
next 24 hours an emergency start over that customer is refused, unless a
**second platform administrator co-signs it**:

1. The second administrator opens /admin/support-access, section "Co-sign
   another operator's emergency start", and enters the customer organization,
   the operator who will start the access, and an escalation reason of at
   least 20 characters. They complete their own step-up, bound to resource kind
   `support_access_emergency_escalation` and that organization
   (`POST /v1/support-access/emergency/escalations`).
2. They give the operator the co-signature id. It is valid for **15 minutes**,
   for **that operator and that organization only**, and is spent by **one**
   start.
3. The operator starts the emergency access with the co-signature id.

Nobody can co-sign their own start. The co-signature lifts the cool-down only:
the caps and the 24-hour limits still apply, and personal accounts stay
refused. The co-signature is on the platform audit trail when it is given
(`identity.support_access.emergency_escalation_cosigned`), and its id, its
approver and its reason are on both trails in the start's own rows. The grant
row records it in `escalation_id`.

## Audit and notices

- **Granting access fails closed.** An emergency start, a customer approval and
  a support-context entry write the grant (or the entry), the platform audit row
  and the customer's own audit row (`/v1/orgs/:id/audit-events`) in one database
  transaction. If either audit write fails, nothing is granted and the operator
  is told to try again (503).
- **Ending access never waits for an audit.** A revocation (staff or customer),
  a withdrawal, a denial or an expiry is tried with both audit rows in one
  transaction. If an audit write fails, the transition is committed on its own
  and the audit rows it still owes are kept on the grant (`owed_audits`,
  `audit_owed_since_utc`). The platform maintenance sweep (every 5 minutes)
  appends them, each grant once, and clears the debt. The staff console shows
  such a grant with `auditPending: true`. Expiry is enforced by the clock on
  every request regardless.
- **Disclosure is audited or not shown.** When the evidence roster or the
  internal search shows record detail under a support grant, its audit row is a
  condition of the answer: if it cannot be written, the request is refused
  (503) and nothing is shown.
- **Notices are information, not approval.** The notices to the customer's
  owners and administrators are written to the notification outbox in the same
  transaction as the grant, so an emergency grant cannot exist without them.
  They are sent right after the commit; a delivery the email provider does not
  accept is retried by the notification retry sweeper and, when its retries are
  spent, recorded as failed on the delivery row. The operator is told what
  happened: accepted by the email provider, still being retried, could not be
  delivered, not sent because email notifications are switched off, or no
  owner or administrator to send to. The console never says the customer "was
  notified" or "informed"; the start is on the customer's audit trail and
  support access page either way.

## Revocation and expiry

- Any owner or administrator of the customer can revoke any support grant over
  it, emergency or approved, from their organization's security page (no
  step-up; 10 decisions a minute per person).
- Any platform staff member can revoke from /admin/support-access.
- A grant ends at its expiry time on the next request, with no sweep needed.

## Changing the policy

The values are constants in
`services/api/src/services/identity/support-access-emergency-policy.ts` and are
mirrored for the console in `apps/web/lib/support-access/supportAccessCopy.ts`
(`EMERGENCY_SUPPORT_POLICY`). Change both, and this document, together. The
integration suite `services/api/test/w5-support-access-hardening.integration.test.ts`
proves each rule against a live database.
