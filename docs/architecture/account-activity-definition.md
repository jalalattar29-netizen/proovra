# Account activity — the one definition

Owner surfaces that read it:

- People: "Last sign-in" (`lastSignInAt`, also sent as `lastLoginAt`) and "Last activity" (`lastActivityAt`), from `services/api/src/services/admin/people.service.ts`.
- Traffic (admin analytics dashboard): "Active accounts" and the signed-in, acted and per-source figures for 24 hours, 7 days and 30 days. These come from `readAccountActivity` / `readActiveAccountSets` in `services/api/src/services/admin/account-activity.service.ts`.

The code that holds the definition is `services/api/src/services/identity/sign-in-activity.ts`. A contract test (`services/api/test/account-activity-definition.test.ts`) scans every analytics emitter in the API and the worker. It fails if an emitted type is unclassified, or if an allow-listed type has no emitter.

Findings closed: PRA-A-05, PRA-A-06, PRA-A-07, PRA-A-19 (activity side), PRA-C-10 (server side). PRA-A-17 and PRA-A-18 were already working and are now covered by tests.

## 1. Definition

**Signed in** (in a period, or the last time). A successful interactive sign-in. Two record sources are used, split at one boundary:

| Source | Counts | Where |
|---|---|---|
| Session inventory: an `authenticated_sessions` row with `parent_session_id_hash IS NULL` and `auth_method` in PASSWORD, MAGIC_LINK, SOCIAL_OAUTH, SAML, OIDC, or NULL (rows written before 2026-10-28) | always | `interactiveSignInSessionWhere()` |
| Legacy `login_completed` analytics event | **only when `created_at` is before the session-inventory boundary** | `legacySignInEventWhere()` |

**Session-inventory boundary** (PRA-A-19): the `issued_at_utc` of the first interactive session row on record (`readSessionInventoryStart`). The boundary comes from the data, so each environment has its own. It is returned to the page as `coverage.sessionInventoryStartAtUtc`, and as the start of the `SIGN_IN` source in `coverage.sources`. The legacy source has its own entry, `LEGACY_SIGN_IN`, whose start is the first legacy event that counts. The dashboard prints both entries in "How far back the records go".

From the boundary on, the session row is the only authority, for People and for the period figures alike. A `login_completed` written after the boundary never counts as a sign-in. That includes one written for a sign-in whose session was refused, which is the ordering defect in PRA-A-04, fixed separately by W1. Before this change, People took "the later of" both sources while the period figures read sessions only.

Not sign-ins: `ADOPTED_LEGACY` rows, extension-derived rows (`parent_session_id_hash` set), `last_seen_at_utc` and heartbeat updates, `/v1/auth/me`, `/v1/auth/session-light`.

**Acted** (in a period, or the last time). At least one qualifying action:

| Source | Record | Actor |
|---|---|---|
| `ACTIVITY_EVENT` | `analytics_events` row whose `event_type` is in `QUALIFYING_ACTIVITY_EVENT_TYPES` and `user_id` is set | Every type except `page_view` is written by an authenticated API route, with `userId` = the account making the request. `page_view` comes from the web browser after analytics consent. |
| `EVIDENCE_CAPTURED` | `evidence.created_by_user_id`, `created_at`, excluding `acquisition_mode = 'SECURE_INTAKE_LINK'` | The account that uploaded or captured, from web upload, the mobile app, Android/iOS screen capture, or the extension capture. |
| `REPORT_REQUESTED` | `report_generation_requests.requested_by_user_id`, `created_at_utc`, where `requested_by_machine_id IS NULL` | A person who asked for a report. |

**Active** = signed in ∪ acted. Each set is narrowed to registered, non-closed accounts (no guest identities, no closed accounts, no ids without an account). Every figure is a count of distinct accounts, so an account appears once however many records show it. "Last activity" in People is the newest record among the three acted sources. It is read by `readLastActivityByAccount`, which uses the same predicates as the active count. A sign-in is never "Last activity".

Windows (PRA-A-17) are rolling, `[now − 24h/7d/30d, now)`, as half-open UTC instants. They are not calendar days. Timestamps leave the API in UTC, and the web formats them in the viewer's time zone.

## 2. Classification of person-initiated work

| Kind | Types (emitter) | Decision |
|---|---|---|
| Navigation, browser | `page_view` (`/v1/analytics/track`, consent-gated, `apps/web/lib/analytics.ts`) | Activity. Unchanged. |
| Navigation, server-seen | `case_list_viewed` (`cases.routes.ts:766, 807`), `case_viewed` (:882), `team_viewed` (`teams.routes.ts:975`) | Activity, by deliberate decision. These are written by `GET /v1/cases`, `GET /v1/cases/:id` and `GET /v1/teams/:id`. A client calls them only because a person opened a screen: the cases page, the evidence case picker, the extension popup, or a native matter. No client polls them; the only interval pollers in the web app are search health and operations health, and neither emits these types. They are the server-side counterpart of a page view. They make navigation count for people who declined analytics and for native and extension users, and they add no client tracking. |
| Cases | `case_created` (:617), `case_access_granted` (:1009), `case_exported` (:1231), `case_updated` (:1432), `case_deleted` (:1592), `case_evidence_added` (:1784), `case_evidence_removed` (:1956), `case_shared` (:2161, :2299), `case_access_revoked` (:2421) | Activity |
| Workspace | `team_updated` (:1556), `team_invite_created` (:2077), `team_member_role_changed` (:2313), `team_member_removed` (:2869), `team_invite_accepted` (:3103), `team_case_linked` (:3517), `team_case_unlinked` (:3652) | Activity. These replace the allow-listed `team_member_invited` and `team_member_joined`, which nothing emitted. |
| Review / AI | `ai_chat_request` (`ai.routes.ts:743`), `ai_capture_session_review` (:873) | Activity |
| Search | `search_suggestions_requested` (`search.routes.ts:856`), fired as the person types | Activity |
| Capture | Durable `EVIDENCE_CAPTURED` (above) | Activity |
| Reports | Durable `REPORT_REQUESTED` (above) | Activity |
| Billing (person on a billing route) | `billing_checkout_started` (`billing.routes.ts:1965, 2641`), `billing_storage_addon_checkout_started` (:2545, :2804), `subscription_plan_changed` (:1003), `subscription_cancellation_requested` (:1095) | Activity |
| Enterprise batch | `batch_job_created` (`enterprise.routes.ts:556`), `batch_job_processing_started` (:853), `batch_job_cancelled` (:1005) | Activity |
| Security operator console | `mfa_recovery_digest_preferences_viewed` (`mfa-admin.routes.ts:1260`), `_snoozed` (:1317), `_resumed` (:1329), `_preview_generated` (:1375), `_test_failed` (:1634), `_test_sent` (:1658), `mfa_recovery_event_feed_viewed` (:1720) | Activity |

Allow-listed types that nothing emitted, now **removed**: `pricing_page_viewed`, `billing_overview_viewed`, `dashboard_viewed`, `admin_dashboard_viewed`, all eight `evidence_*` types (evidence work is counted from the durable `EVIDENCE_CAPTURED` source), `report_downloaded`, `verification_package_generated`, `verification_package_downloaded`, `billing_checkout_redirected`, `team_member_invited`, `team_member_joined`. The client ingest has accepted only `page_view` (`ANALYTICS_EVENT_NAMES`), so none of these could have been written recently. Historical rows of these types, if any exist, no longer count. People who wrote them are still counted through sessions and evidence for the same periods.

## 3. Excluded (not activity)

| Excluded | Why | How |
|---|---|---|
| `report_generated` (`worker/src/processor.ts`, `appendWorkerAnalyticsEvent`) | PRA-A-07. The worker writes it under the evidence owner for every generation, including the completion fan-out `api.evidence-complete` that follows an intake submission. A person's request is already counted, at the moment they asked, from `report_generation_requests`. | Removed from the allow-list. The worker now writes `metadata.trigger` (`person` or `system`) and `metadata.requestedByUserId`, read from the run's request row (`reportGenerationTrigger`). This lets the Traffic feed and any reader tell the two apart. `userId` stays the owner, so the report funnel is unchanged. |
| Intake processing on behalf of an owner | The submission came from an outside party. | `SECURE_INTAKE_LINK` evidence is excluded. Its machine-requested report is excluded by `requested_by_machine_id`. |
| Machine report requests (`api.evidence-complete`, `api.output-hold-release`, anchoring `ots-anchored-version`) and requests with no requester | Platform work | `personRequestedReportWhere` |
| `login_completed`, `register_completed`, `logout_completed`, `password_reset_completed` | Sign-in is its own figure. Registration on its own is not activity. The last two are not emitted. | Not listed |
| `mfa_recovery_verify_succeeded`, `_failed`, `_page_viewed` | An account-recovery ceremony. The caller may be anonymous; the emailed token is the credential. | `NON_ACTIVITY_ANALYTICS_EVENT_TYPES` |
| `billing.service.ts` events: payment, subscription, checkout completed, storage add-on lifecycle (`trackBillingEvent`, :202, :399, :624, :886, :1092, :1158), `team_seat_limit_reached` (:1211) | Written by the platform: provider webhooks, registration, plan sync, limits. | `NON_ACTIVITY_ANALYTICS_EVENT_TYPES` |
| `billing_plan_changed`, `billing_storage_addon_canceled` | The same name is written by the platform AND by a route, so the name cannot tell a person from the platform. The `billing_plan_changed` route is refused in production. | `NON_ACTIVITY_ANALYTICS_EVENT_TYPES`. A person cancelling an add-on is still counted through their other actions in the same visit. |
| Background sweeps, reconcilers, automated retries, delivery workers, system maintenance | They write no qualifying analytics row and no person-attributed durable row. | No source |
| Heartbeats, polling, `/v1/auth/me`, session-light, health probes | They write no event. They only touch `last_seen_at_utc`, which no reader uses. | No source |
| Guest identities, closed accounts, anonymous traffic | Not registered accounts | `registeredAccountWhere()` |

Security events (`security_events`) and audit rows are not activity sources. Their attribution is mixed: the worker writes audit rows under the evidence owner, and security events carry the actor only inside `details` (PRA-A-09, owned by W2).

## 4. Inventory

### 4.1 Analytics event emitters (`analytics_events`)

Writers: `writeAnalyticsEvent` (`services/api/src/services/analytics-event.service.ts`), called through route helpers (`fireCaseAnalyticsEvent`, `fireTeamAnalyticsEvent`, `fireAiAnalytics`, `fireSearchAnalytics`, `fireBillingAnalyticsEvent`, `fireEnterpriseAnalyticsEvent`, `fireLoginCompletedAnalytics`, `fireRegisterCompletedAnalytics`, `noteInteractiveSignIn`), `trackBillingEvent` (billing.service), direct calls in `mfa-admin.routes.ts` and the ingest `/v1/analytics/track` (`analytics.routes.ts:1460`, `page_view` only), plus the worker's `appendWorkerAnalyticsEvent`.

| Type | Emitter (file:line of the call) | Class |
|---|---|---|
| ai_capture_session_review | api/src/routes/ai.routes.ts:873 | activity |
| ai_chat_request | api/src/routes/ai.routes.ts:743 | activity |
| batch_job_cancelled | api/src/routes/enterprise.routes.ts:1005 | activity |
| batch_job_created | api/src/routes/enterprise.routes.ts:556 | activity |
| batch_job_processing_started | api/src/routes/enterprise.routes.ts:853 | activity |
| billing_checkout_completed | api/src/services/billing.service.ts:624 | platform |
| billing_checkout_started | api/src/routes/billing.routes.ts:1965, 2641 | activity |
| billing_payment_failed / _refunded / _succeeded | api/src/services/billing.service.ts:624 | platform |
| billing_plan_changed | api/src/routes/billing.routes.ts:2897; api/src/services/billing.service.ts:202, 399 | ambiguous, excluded |
| billing_storage_addon_activated / _updated / _past_due / _pending / _expired / _failed | api/src/services/billing.service.ts:1092 | platform |
| billing_storage_addon_canceled | api/src/routes/billing.routes.ts:1374; api/src/services/billing.service.ts:1092, 1158 | ambiguous, excluded |
| billing_storage_addon_checkout_started | api/src/routes/billing.routes.ts:2545, 2804 | activity |
| billing_subscription_canceled / _created / _updated | api/src/services/billing.service.ts:886 | platform |
| case_access_granted | api/src/routes/cases.routes.ts:1009 | activity |
| case_access_revoked | api/src/routes/cases.routes.ts:2421 | activity |
| case_created | api/src/routes/cases.routes.ts:617 | activity |
| case_deleted | api/src/routes/cases.routes.ts:1592 | activity |
| case_evidence_added | api/src/routes/cases.routes.ts:1784 | activity |
| case_evidence_removed | api/src/routes/cases.routes.ts:1956 | activity |
| case_exported | api/src/routes/cases.routes.ts:1231 | activity |
| case_list_viewed | api/src/routes/cases.routes.ts:766, 807 | activity (navigation) |
| case_shared | api/src/routes/cases.routes.ts:2161, 2299 | activity |
| case_updated | api/src/routes/cases.routes.ts:1432 | activity |
| case_viewed | api/src/routes/cases.routes.ts:882 | activity (navigation) |
| login_completed | api/src/routes/auth.routes.ts:648 (password, Google, Apple, MFA verify); api/src/services/identity/sign-in-activity.ts (`noteInteractiveSignIn`: verification link, OIDC, SAML, SSO native, MFA enrolment) | sign-in (legacy source, before the boundary only) |
| mfa_recovery_digest_preferences_viewed / _snoozed / _resumed / _preview_generated / _test_sent / _test_failed | api/src/routes/mfa-admin.routes.ts:1260, 1317, 1329, 1375, 1658, 1634 | activity |
| mfa_recovery_event_feed_viewed | api/src/routes/mfa-admin.routes.ts:1720 | activity |
| mfa_recovery_verify_failed / _page_viewed / _succeeded | api/src/routes/mfa-admin.routes.ts:914, 957, 902 | recovery ceremony, excluded |
| page_view | api/src/routes/analytics.routes.ts:1460 (ingest; web only, after consent) | activity |
| register_completed | api/src/routes/auth.routes.ts:666 | excluded |
| report_generated | worker/src/processor.ts (`appendWorkerAnalyticsEvent`, after a committed report) | worker, excluded |
| search_suggestions_requested | api/src/routes/search.routes.ts:856 | activity |
| subscription_cancellation_requested | api/src/routes/billing.routes.ts:1095 | activity |
| subscription_plan_changed | api/src/routes/billing.routes.ts:1003 | activity |
| team_case_linked | api/src/routes/teams.routes.ts:3517 | activity |
| team_case_unlinked | api/src/routes/teams.routes.ts:3652 | activity |
| team_invite_accepted | api/src/routes/teams.routes.ts:3103 | activity |
| team_invite_created | api/src/routes/teams.routes.ts:2077 | activity |
| team_member_removed | api/src/routes/teams.routes.ts:2869 | activity |
| team_member_role_changed | api/src/routes/teams.routes.ts:2313 | activity |
| team_seat_limit_reached | api/src/services/billing.service.ts:1211 | platform |
| team_updated | api/src/routes/teams.routes.ts:1556 | activity |
| team_viewed | api/src/routes/teams.routes.ts:975 | activity (navigation) |

Line numbers are at base `2935fe87a`. The contract test regenerates this list from source, so it never goes stale.

### 4.2 Durable server-side sources

| Record | Actor column | Used | Note |
|---|---|---|---|
| `authenticated_sessions` | `user_id`, `issued_at_utc`, `auth_method`, `parent_session_id_hash` | yes (sign-in) | Written at every interactive sign-in before the token is issued |
| `analytics_events` (`login_completed`) | `user_id`, `created_at` | yes (legacy sign-in, before the boundary) | |
| `evidence` | `created_by_user_id`, `created_at`, `acquisition_mode` | yes (acted) | Covers web upload, mobile app, Android/iOS screen capture, extension capture |
| `report_generation_requests` | `requested_by_user_id`, `requested_by_machine_id`, `created_at_utc` | yes (acted) | Human requests only |
| `cases`, `team_members`, case/team links | owner / member ids | no | The route events above already record the person's action at the moment it happened. A row's creation alone would duplicate them. |
| `admin_audit_logs` / audit logs | `user_id` | no | Mixed attribution: the worker writes audit rows under the evidence owner (`appendWorkerAuditLog`) |
| `security_events` | actor only in `details` | no | No `user_id` column value (PRA-A-09) |
| `authenticated_sessions.last_seen_at_utc` / heartbeat | — | no | Request traffic, including polling |

## 5. Clients (PRA-A-06, PRA-C-10)

- **Web app.** Sign-ins, every server-recorded action above, and `page_view` after analytics consent.
- **Native app.** Sends no analytics, and none was added. It counts through sign-ins (the same session rows, PRA-A-15). It also counts through the server-recorded actions it causes: `GET /v1/cases/...`, search suggest, the billing plan change, workspace actions, captures (`PROOVRA_MOBILE_APP`, `DIRECT_SCREEN_CAPTURE_*` evidence), and report requests.
- **Browser extension.** Its sessions derive from a web session and are not sign-ins. It counts through `GET /v1/cases` (popup), case creation and `DIRECT_WEB_CAPTURE_EXTENSION` captures.

**Coverage limit, stated on the page:** a native or extension user whose only use in a period was browsing screens the server does not record is not counted as active for that period. Examples are the evidence list, evidence detail and the inbox, opened on a sign-in from an earlier period. The same browsing in the web app counts only with analytics consent. Consent rules are unchanged, and no page-view tracking was added or duplicated.

## 6. Not changed here

- When `login_completed` is emitted (only after an admitted session): W1, auth routes.
- Admin user-detail sign-in history and timeline attribution: W2.
- `services/api/src/services/organization/admin-organizations.service.ts` reads the organisation's "last login" from `login_completed` only. It is not a People or Traffic figure, so it was left as it is (see W3-REPORT).
