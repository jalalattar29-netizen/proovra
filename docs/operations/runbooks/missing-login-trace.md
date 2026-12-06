# Missing login trace (read-only)

**Purpose.** A customer or the owner says "I signed in and it is not shown" (or "my sign-in is missing"). This procedure finds out, read-only, whether a sign-in was completed, started, or never reached the platform, and how to state the answer without claiming more than the records can prove.

**Origin.** Post-release audit 2026-12-06 (PRA-D-01, PRA-A-11, PRA-D-08). The reported missing login turned out to be no sign-in at all after the last recorded one; the console pages the owner was reading either excluded customer sign-ins by design or did not name the account.

**Read-only.** Nothing in this procedure writes, repairs, merges, revokes or re-sends anything. If a step would need a write, stop and escalate.

## What the reporter supplies (privately)

Ask for these through a private channel. Never paste them into a ticket, chat or commit, and never write them into this file:

1. **Account**: the address they believe they used (and whether they might have used another address, or Google / Apple with a different address).
2. **Approximate time**, with their time zone (the console shows Europe/Berlin; the database stores UTC).
3. **Method**: password, email-verification link, Google, Apple, company single sign-on (SAML / OIDC).
4. **Device and client**: browser on a computer, phone browser, the mobile app, the browser extension.

## Symptoms

- "Last sign-in" on People or the person's page does not show the expected time.
- The sign-in is not in Admin activity (`/admin/audit`). That page records **administrator actions only**; customer sign-ins are never there.
- The sign-in is not visible on the Global timeline's default view.

## Blast radius

One account, one reported moment. Do not widen the search to other accounts unless the reporter's address turns out to belong to a different account (step 1).

## Detection: where to look, in order

Use the console first; use read-only SQL only where the console has no view.

### 1. Is it an account at all?

- **People** (`/admin/users`), search the address. Search is case-insensitive over address and name.
- If nothing matches and the address is a **sales lead, demo request or invitation**, People says so under the empty result ("matches a sales lead, not an account"). A lead is not an account and cannot sign in.
- Several accounts can share one mailbox (for example a Google account and an Apple account created separately). Check each one; never merge them.

### 2. The account's sign-ins and sessions

- Open the person (`/admin/users/<id>`) → **Sign-ins & sessions**. Use **Sign-ins only** to hide extension and adopted-legacy sessions.
- Each row is an `authenticated_sessions` inventory row. Every interactive sign-in (password, email-verification link, Google / Apple, OIDC, SAML, including any finished with a second factor) writes one row **before** its session is handed out.
- **Recorded state** is Active (not revoked, not expired), Revoked or Expired. It is **not** "online". "Last request seen" is the session's last sampled request, not presence.
- Across all accounts: **Global timeline** (`/admin/timeline?source=sign_in`) lists interactive sign-ins with the account named.

### 3. The `login_completed` analytics event

- Table `"AnalyticsEvent"`, `"eventType" = 'login_completed'`, `"userId" = <id>`. Written by every interactive sign-in, alongside the session row.
- Business insight → Recent platform activity shows these rows with the account column.

### 4. Was a Google / Apple sign-in even started?

- Table `social_sign_in_nonces`. The web login and registration pages (and the app) mint one Google and one Apple nonce when the page loads, whether or not the person clicks.
- A row's presence near the reported time proves a sign-in page was opened. Its consumption proves a Google / Apple token was presented.

### 5. Second factor

- Table `mfa_pending_challenges` (`user_id`, `purpose`, `created_at`, `consumed_at`, `expires_at`). A challenge row means the first factor succeeded and a second factor was asked for. A row that was never consumed means the person did not finish.
- Security events `mfa_verification_failed`, `mfa_challenge_*` on the Global timeline (source Security event; tick "Show system events" for the cleanup job's own rows).

### 6. Failed or refused attempts

- Security events `auth_login_failed`, `suspicious_session_detected`, `step_up_denied` on the Global timeline. Rows written after the attribution release (migration `20281207020000_security_event_attribution`) name their **actor** (only a verified signed-in requester), the **subject** account it is about ("About: …"), or **System (producer)** for sweeps. Rows from before that read "Unknown (not recorded)".

## Logs to inspect

API request logs for `/v1/auth/*` around the reported time, filtered by route and status only. Never search logs by the customer's address and never copy tokens, cookies or full IP addresses out of them.

## Coverage and retention limits (state these with every answer)

| Source | Covers | Does not cover |
|---|---|---|
| `authenticated_sessions` | every interactive sign-in since the inventory existed (from 27 May 2026); method recorded from 28 Oct 2026 | sign-ins before the inventory; whether the client was the web app or the mobile app (not recorded per session) |
| `login_completed` (`"AnalyticsEvent"`) | interactive sign-ins, fire-and-forget | a write that failed silently; before May 2026 |
| `social_sign_in_nonces` | Google / Apple sign-in pages opened | rows are **deleted about 1 hour after they expire** by the next nonce mint, so only recent attempts are visible; password and email-link pages arm them too, so a nonce is not a Google / Apple sign-in |
| `mfa_pending_challenges` | second-factor prompts | rows are **deleted about 1 hour** after expiry or use by the worker's challenge cleanup |
| `security_events` | failed sign-ins and second factors, risk signals | attribution only for rows written after migration 20281207020000; failed password attempts for an address that has no account carry no subject |
| Admin activity (`/admin/audit`) | administrator actions | customer sign-ins (by design) |

## Safe recovery procedure (stating the conclusion)

Only one of these, with the coverage line:

- **Found**: "A <method> sign-in to account <short id> was recorded at <time Berlin> (<time UTC>)." Point to the row.
- **Started, not finished**: "A sign-in page was opened / a second factor was asked for at <time>, and no session was issued." Name the source.
- **Not found within coverage**: "No sign-in, login event, second-factor prompt or sign-in page for this account is recorded between <from> and <to>. These sources cover <coverage>; a sign-in to a different account, or an attempt that never reached the platform, would not appear here."

Never write "the user did not sign in" without the window and the sources, and never claim absence for a period a source does not cover (for example a nonce older than about an hour, or a sign-in before 27 May 2026).

## Rollback procedure

None: this procedure changes nothing. If a step was run by mistake against the wrong account, record that in the private ticket; no data was altered.

## Validation steps

- Ask the reporter for one fresh, normal sign-in while you watch **Sign-ins & sessions** for their account. It appears within seconds. If it does not, escalate (step "Escalation conditions").
- Check that the reporter's address and the account you traced are the same (step 1).

## Escalation conditions

- A fresh sign-in succeeds for the reporter but no session row appears: a recording defect. Escalate to engineering with the time and method only.
- The reporter's address resolves to more than one account and they cannot say which one they used.
- The question needs data outside these sources (provider-side Google / Apple logs, identity provider logs for SSO): escalate to the workspace's IdP administrator.

## DO NOT DO THIS

- Do not merge accounts, change a provider, re-send verification emails or revoke sessions as part of a trace.
- Do not paste the customer's address, IP address, user agent or any token into tickets, chats, commits or logs.
- Do not conclude "no sign-in" from Admin activity: customer sign-ins are never there.
- Do not treat "Active" session state or "last request seen" as proof that the person is online.
- Do not infer the registration channel or the sign-in client from a sign-in row.
