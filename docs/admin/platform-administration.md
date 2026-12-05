# Platform administration: authority, verification and the operator command

This describes how an account comes to hold platform administration, how that
authority is checked on every request, and how it is granted, revoked and
recovered. It reflects the code as of the owner-administration remediation
(OA-23, OA-24, OA-31, OA-34).

## Where platform authority comes from

An account is an effective platform administrator when either is true, read on
every request (never from the session token):

| Source | What it is | Changed by |
| --- | --- | --- |
| **Database** | `User.platformRole = 'admin'` | the operator command below |
| **Environment** | the account's id is listed in `PLATFORM_ADMIN_USER_IDS` | changing configuration and redeploying |

An account can hold both; removing one does not remove the other. The console
shows the source to platform administrators: a person's detail page
(`/admin/users/<id>`) shows "Platform admin" with "Source: database role",
"Source: deployment configuration" or both (`platformAuthority` on
`GET /v1/admin/users/:id`), and the context envelope carries
`platform.adminAuthoritySources` for the signed-in administrator.

The allow-list value is configuration. It is never returned by an API or
printed by the operator command; only whether a given account is on it, and how
many entries name no usable account.

## What a session needs to use that authority

1. **A second factor, verified at sign-in.** A session that never verified one
   is refused (`PLATFORM_ADMIN_MFA_REQUIRED`): sign in again with the second
   factor.
2. **Verified within the previous 30 minutes.** After that the platform admin
   context lapses (`PLATFORM_ADMIN_REVERIFICATION_REQUIRED`). The ordinary
   session is kept — nothing is signed out and no draft is lost. The console
   offers "Verify to continue": the administrator answers a step-up challenge
   of purpose `PLATFORM_ADMIN_REVERIFY` with an enrolled factor, and the request
   that was refused is repeated. The renewal is bound to the session that
   answered it and lasts 30 minutes.
3. **A fresh step-up for each sensitive mutation.** In the platform admin
   context, a step-up approval is accepted only within 5 minutes of being
   approved, is bound to the action and its target, and is spent once.

The context envelope reports the state as `platform.adminVerification`:
`verified`, `reverification_required` or `mfa_sign_in_required`.

## Which operations take a step-up

By what the operation does, not by its name. The table lives in code, with the
side effects of each route as established from its service:
`services/api/src/services/operations/step-up-classification.ts`.

- **Read-only** — no step-up.
- **Records** (an additive or inert record: staging a signer, annotating an
  incident) — no step-up.
- **Consequential** (a persisted verdict operators rely on, queued work, key
  material in use, removal of work) — step-up. Backup validation and restore
  validation are both in this class: each runs read-only probes and persists
  the validation report the readiness overview presents; neither restores
  anything. Queue retry, replay and cancel derive the need from the real job.

Every consequential route is gated: signing a single custody event and queuing
a record recovery from an incident take a step-up bound to the event or the
incident. A test refuses a consequential entry with no step-up unless it
carries an explicit recorded justification (none does).

## Granting and revoking: the operator command

There is no web control that edits the platform role. An operator with shell
access to the API host runs:

```
# who holds authority, and from where (read-only)
pnpm --filter proovra-api tsx scripts/platform-admin-authority.ts list

# plan a grant — a DRY RUN, the default; nothing is written
pnpm --filter proovra-api tsx scripts/platform-admin-authority.ts grant \
  --target <user-id> --actor <admin-user-id> --reason "why (10+ characters)"

# write it
... grant --target <user-id> --actor <admin-user-id> --reason "..." --apply

# revoke
... revoke --target <user-id> --actor <admin-user-id> --reason "..." [--apply]
```

Rules it enforces:

- **An authorized actor and a reason.** `--actor` must be an effective platform
  administrator on an account that is not closed. The reason is recorded.
- **Never the last administrator.** A revoke that would leave no effective
  administrator is refused. Grant the successor first.
- **Both sources are accounted for.** Revoking the database role of an account
  that is also on the allow-list is allowed and says plainly that the account
  REMAINS an administrator until its id is removed from
  `PLATFORM_ADMIN_USER_IDS` and the API is redeployed. An account that is an
  administrator only through the allow-list has no database role to revoke.
- **Audited, atomically.** The role change and its platform audit record
  (`admin.platform_admin_granted` / `admin.platform_admin_revoked`: actor,
  target, reason, sources before and after) commit in one transaction. If the
  record cannot be written, the role does not change.
- **Immediate.** The gate reads the role on every request, so a revoked
  administrator's open session is refused at its next request.

Exit status: `0` planned or applied (including "nothing to change"), `2`
refused, `1` unexpected failure.

## Emergency bootstrap and recovery

Two paths exist for a deployment with **no** effective administrator (a new
installation, or every administrator lost). Both need access the platform
already treats as root: the API host's shell, or its deployment configuration.

1. **Bootstrap grant.** With no effective administrator there is nobody to name
   as the actor:

   ```
   ... grant --target <user-id> --bootstrap --reason "first administrator: <ticket>" --apply
   ```

   It is refused whenever any effective administrator exists, and is recorded
   as `admin.platform_admin_granted` with authority `BOOTSTRAP`.

2. **Configuration.** Add the account's id to `PLATFORM_ADMIN_USER_IDS` and
   restart the API. The account is an administrator from the next request (it
   still needs a second factor at sign-in). Use the command to grant the
   database role afterwards and remove the id from the allow-list, so authority
   is on the audited path again. Allow-list changes are not recorded in the
   audit trail — they are recorded by whatever records deployment
   configuration changes.

A platform administrator who has lost their second factor is recovered by
**another** platform administrator from that account's People detail page
(platform factor recovery), not by this command.

## Customer suspension and resume

Suspending or resuming a customer organization requires a reason and a reason
category. The free-text reason is recorded in the platform audit trail only
(`admin.organization_suspended` / `admin.organization_resumed`); the customer's
own trail and the notice sent to the organization's owners and administrators
carry the category only. The notice is sent after the change is committed; if
it cannot be sent the change stands, and the response and the platform trail
(`admin.organization_suspension_notice` / `admin.organization_resume_notice`)
say what happened to it. "Sent" means accepted by the mail provider, not proof
of delivery.
