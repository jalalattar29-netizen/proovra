/**
 * Phase IA-surface-tier — centralized product-surface visibility model.
 *
 * The platform serves a wide surface area (capture, governance, reviewer
 * ops, intelligence, organization admin, internal tools …). The current
 * go-to-market target is INDIVIDUALS, INDEPENDENT LAWYERS, SMALL LAW
 * OFFICES, JOURNALISTS, PRIVATE INVESTIGATORS, INSURANCE / CLAIM
 * CONSULTANTS, and SMALL PROFESSIONAL TEAMS. The product must feel
 * simple and focused — NOT like a full enterprise/government investigation
 * suite — at first login.
 *
 * This module is the SINGLE SOURCE OF TRUTH for which surfaces are
 * visible / accessible to which audience.
 *
 *   * Path-prefix based — rules match the URL pathname, independent of
 *     the routeRegistry id, so it covers routes that have not yet been
 *     registered AND routes that are registered with multiple ids.
 *   * Conservative defaults — an unmapped path is treated as CORE
 *     (visible to every authenticated user). This prevents accidental
 *     hiding of a new route that hasn't been classified yet.
 *   * NO backend deletion — the underlying API routes still exist and
 *     are still permission-gated by the API. This module ONLY governs
 *     what the WEB UI shows + what the WEB middleware lets through.
 *
 * Tier semantics:
 *
 *   CORE          — visible to every plan + every role. The simple
 *                   sidebar for a personal-account user.
 *   PROFESSIONAL  — visible on PRO+ plans (paid individual / small
 *                   team). Hidden on FREE/PAYG unless promoted.
 *   ENTERPRISE    — visible only when the workspace is enterprise (or
 *                   the user has an explicit reviewer/governance role).
 *                   Hidden by default for personal + team plans.
 *   INTERNAL      — platform-admin / debug surfaces. Never visible to
 *                   workspace users regardless of plan.
 *
 * Direct-access policy (when a non-eligible user types the URL):
 *
 *   "allow"     — render normally (CORE default).
 *   "redirect"  — server middleware 308s to the configured redirectTo
 *                 (defaults to /home). Used for plan-gated surfaces:
 *                 the user might upgrade, so we don't 404.
 *   "notFound"  — server middleware rewrites to /not-found, returning
 *                 the standard 404 page. Used for INTERNAL surfaces
 *                 and feature-removed legacy paths.
 *   "forbidden" — server middleware rewrites to /403 (or a forbidden
 *                 page). Used when the surface exists for the plan but
 *                 the user lacks the role.
 *
 * This file is read by:
 *   - `apps/web/lib/surface/access.ts`  — `canAccessSurface`,
 *     `getVisibleSurfaces`, `getDirectAccessDecision`
 *   - `apps/web/middleware.ts`          — direct-URL backstop
 *   - `apps/web/lib/navigation/*`       — sidebar / All Tools filter
 *
 * Future expansion: when product packaging adds an ENTERPRISE plan, the
 * tier model upgrades automatically because the SERVER-projected
 * `PlatformContextFlags.isEnterpriseWorkspace` are already wired in.
 *
 * T-125 / ARCH-09 — TWO WEB GATE ENGINES: WHO DECIDES WHAT (2026-11-24).
 *
 *   1. The route registry (`lib/navigation/routeRegistry.ts` +
 *      `resolveRouteAccess`) is THE access authority for a registered
 *      destination: role capabilities, active-space kind, Enterprise
 *      workspace (`ENTERPRISE_ONLY_ROUTE_IDS`) and the commercial
 *      entitlement (`requiredPlanFeature` / `navPlanFeature` /
 *      `readRetainedPlanFeature`). Sidebar, command palette, All Tools and
 *      `PageRouteGate` read it.
 *   2. This table is the PATH-PREFIX layer: it covers sub-paths and routes
 *      with no registry entry of their own, decides how a refused direct URL
 *      is PRESENTED (`redirect` + target, `notFound`, `forbidden` + copy),
 *      feeds the unauthenticated middleware backstop (INTERNAL only), and its
 *      coarse tier (PROFESSIONAL / ENTERPRISE / INTERNAL) is the fail-closed
 *      fallback while the envelope is unknown. It is mounted by
 *      `EnterpriseSurfaceLayout` -> `SurfaceGate` and read by
 *      `canAccessSurface` link checks.
 *   PRECEDENCE: a page under an Enterprise route group passes SurfaceGate
 *   (layout, outer) and then PageRouteGate (page, inner); it opens only when
 *   both allow, and SurfaceGate's presentation wins when both refuse.
 *   ENTITLEMENT: a rule no longer declares an entitlement key of its own. It
 *   names the registry route it follows (`entitlementRouteId`) and
 *   `lib/surface/access.ts` reads that route's `requiredPlanFeature` (and
 *   `readRetainedPlanFeature`), so the two engines cannot disagree on a plan
 *   question again (`/review/queues` used to read reviewerOperationsIncluded
 *   here and reviewQueuesIncluded there). Equivalence for every page both
 *   engines gate, per Free / Pro / Team / Enterprise context, is proven by
 *   `__tests__/navigation-contract-resolves.test.ts`.
 */

/** Tier the surface belongs to. Determines who sees it. */
export const SURFACE_TIERS = [
  "CORE",
  "PROFESSIONAL",
  "ENTERPRISE",
  "INTERNAL",
] as const;
export type SurfaceTier = (typeof SURFACE_TIERS)[number];

/** What happens when a non-eligible user types the URL directly. */
export const DIRECT_ACCESS_POLICIES = [
  "allow",
  "redirect",
  "notFound",
  "forbidden",
] as const;
export type DirectAccessPolicy = (typeof DIRECT_ACCESS_POLICIES)[number];

export type SurfaceTierRule = {
  /**
   * Path-prefix matched against `req.nextUrl.pathname`. An entry like
   * `/governance` matches `/governance` AND `/governance/anything`.
   * For more precise matches the pattern can include the full path
   * (e.g. `/investigation/graph`). First-match-wins evaluation.
   */
  pathPrefix: string;
  tier: SurfaceTier;
  /**
   * T-125 — the registry route whose COMMERCIAL ENTITLEMENT this rule follows
   * (OpsCenter visibility remediation 2026-07-18 introduced the override; it
   * used to name a `planFeatures` key here, a second copy that drifted). The
   * decision reads that route's `requiredPlanFeature` (and
   * `readRetainedPlanFeature`: PRO-R3-06 / DEC-10, existing material stays
   * readable after a lapse) from the backend-computed `envelope.planFeatures`
   * wherever the envelope is available; `tier` remains only the fail-closed
   * fallback while the value is unknown (loading / degraded envelope). Must
   * name a registry route that declares `requiredPlanFeature` (pinned by
   * test). A plain string so the middleware bundle never imports the registry.
   */
  entitlementRouteId?: string;
  /**
   * Match the path EXACTLY rather than as a prefix. Used where one console
   * (`/review`) shares its prefix with surfaces that keep a different rule.
   */
  exact?: boolean;
  directAccessPolicy: DirectAccessPolicy;
  /**
   * For `redirect` policy. Defaults to `/home`. Operators see a friendly
   * landing instead of a hard 404 — they might upgrade.
   */
  redirectTo?: string;
  /**
   * For `forbidden` policy: the user-facing sentence SurfaceGate shows, when
   * the generic "may require permissions or a plan" is not specific enough.
   */
  forbiddenMessage?: string;
  /**
   * One-liner used by smoke tooling + dashboards. Not user-facing.
   */
  reason: string;
};

/**
 * Ordered rule set — FIRST MATCH WINS. Specific paths come BEFORE the
 * broad prefix that contains them.
 *
 * Pattern matching is greedy on path-segment boundaries:
 *   `/foo` matches `/foo` and `/foo/bar` but NOT `/foobar`.
 */
export const SURFACE_TIER_RULES: ReadonlyArray<SurfaceTierRule> = [
  // ---------------------------------------------------------------------
  // CORE — the simple normal-user surface. Every authenticated user
  // sees these in the sidebar. Direct URL renders normally.
  // ---------------------------------------------------------------------
  { pathPrefix: "/home", tier: "CORE", directAccessPolicy: "allow", reason: "home dashboard" },
  { pathPrefix: "/capture", tier: "CORE", directAccessPolicy: "allow", reason: "evidence capture" },
  { pathPrefix: "/cases", tier: "CORE", directAccessPolicy: "allow", reason: "case workspace" },
  { pathPrefix: "/evidence-requests", tier: "CORE", directAccessPolicy: "allow", reason: "evidence request lifecycle" },
  // Evidence detail + listing + report-latest are CORE.
  { pathPrefix: "/evidence", tier: "CORE", directAccessPolicy: "allow", reason: "evidence vault" },
  { pathPrefix: "/search", tier: "CORE", directAccessPolicy: "allow", reason: "search surface" },
  { pathPrefix: "/reports", tier: "CORE", directAccessPolicy: "allow", reason: "report generation" },
  // Phase IA-surface-tier-pricing — `/teams` is a TEAM-collaboration
  // surface. Per the pricing page it unlocks at PRO/TEAM (PRO = up to 2
  // teams, TEAM = up to 5 teams).
  { pathPrefix: "/teams", tier: "PROFESSIONAL", directAccessPolicy: "redirect", reason: "workspace (PRO/TEAM)" },
  // Workspace People resolver — the static entry point that replaces itself
  // with `/teams/<activeWorkspaceId>`. It MUST carry the same tier as its
  // destination: a resolver that admits someone the destination refuses just
  // moves the refusal one navigation later, and a resolver stricter than its
  // destination hides a surface the plan includes.
  { pathPrefix: "/people", tier: "PROFESSIONAL", directAccessPolicy: "redirect", reason: "workspace people (PRO/TEAM) — resolver for /teams/[id]" },
  // OpsCenter visibility remediation (2026-07-18) — `/intake-links` is
  // gated by the COMMERCIAL ENTITLEMENT (PLAN_CAPABILITIES.intakeIncluded:
  // PAYG/PRO/TEAM/ENTERPRISE include intake; FREE does not). The rule's
  // `entitlementOverride` makes the backend-computed
  // `envelope.planFeatures.intakeIncluded` the source of truth wherever
  // the envelope is available; the PROFESSIONAL tier remains ONLY as the
  // fail-closed fallback while the envelope is loading/unknown. The
  // previous plan-literal PRO/TEAM tier wrongly excluded PAYG, which the
  // canonical catalog includes.
  //
  // B3B-F-104 (Free-user audit 0ea0, owner directive) — the direct URL now
  // ALWAYS loads (as `/cases` does): a plan without intake gets the page in
  // manage-only mode so standing links stay reachable and revocable. Whether
  // the entry is OFFERED in navigation is the route registry's
  // `navPlanFeature: "intakeIncluded"`, and creation is refused by the page
  // and by the API on the plan.
  { pathPrefix: "/intake-links", tier: "CORE", directAccessPolicy: "allow", reason: "intake links (manage-only without intakeIncluded; creation per entitlement)" },
  // OpsCenter visibility remediation (2026-07-18) — the Operations
  // Center is an OPERATIONAL surface, not a paid-plan surface. The
  // backend serves /v1/me/inbox to every authenticated account, mandatory
  // evidence-integrity items are delivered to every plan, and the
  // categories INSIDE the surface are governed by the canonical
  // operationalEligibility projection + actual-item override
  // (operationsFilterPolicy). Tier is therefore CORE; the previous
  // plan-literal PROFESSIONAL tier left FREE users receiving operational
  // items with no surface to work them.
  // ATTENTION ARCHITECTURE PHASE 5 (2026-08-22) — /notifications is the
  // PERSONAL NOTIFICATION CENTRE, and /inbox is its permanent compatibility
  // path. Both are CORE: a person's own mail is not a paid feature, and what
  // they may SEE inside it is decided server-side by the aggregation's own
  // authorization, never by a surface tier.
  //
  // These two rules must precede the delivery-log rule further down, which
  // used to own /notifications — first match wins, and the log is now at
  // /settings/notifications/deliveries.
  { pathPrefix: "/notifications", tier: "CORE", directAccessPolicy: "allow", reason: "personal notification centre — content governed server-side by the aggregation's authorization" },
  { pathPrefix: "/inbox", tier: "CORE", directAccessPolicy: "allow", reason: "compatibility path for the personal notification centre; 308s to /notifications" },
  // ATTENTION ARCHITECTURE PHASE 4B (2026-08-22) — /operations MOVED here
  // from the INTERNAL tier, where it was `directAccessPolicy: "notFound"` and
  // described as "platform operations".
  //
  // It is not platform operations. It is the workspace's own unresolved work,
  // and a tenant admin looking at a failed report needs it. The surface tier
  // is CORE for the same reason the notification centre is: what a caller may
  // actually SEE is decided by the OPERATIONS_VIEW capability and by the
  // route gate, not by a tier that 404s the URL before either can be asked.
  //
  // PROOVRA's internal consoles did not move. They are under
  // `/admin/platform/*`, and `/ops` above (the raw platform ops console)
  // stays INTERNAL.
  // PV-PLACE-001 — three workspace-administration consoles moved here from
  // /admin/platform/*. They were ENTERPRISE-tier under /admin and stay so:
  // the move changes their URL and gate (tenant, not platform), not their
  // package. First match wins, so these precede the CORE /operations prefix.
  // PRA-B-14 — as B7A-F-007 did for Quotas: a Free deep link (an emailed or
  // bookmarked link) is TOLD batch analysis is not on its plan instead of being
  // bounced to Home without a word. The gate itself is unchanged.
  { pathPrefix: "/operations/batch-analysis", tier: "PROFESSIONAL", directAccessPolicy: "forbidden", forbiddenMessage: "Batch analysis is part of the Pro plan and isn't included in this workspace's current plan.", reason: "batch analysis (PRO upsell; moved from /dashboard/batch-analysis)" },
  // B7A-F-007 (Free-user audit 0ea0) — a Free visit is TOLD the quota dashboard
  // is not on its plan (SurfaceGate's forbidden state, as native says "not
  // included") instead of being bounced to Home without a word.
  { pathPrefix: "/operations/quotas", tier: "PROFESSIONAL", directAccessPolicy: "forbidden", forbiddenMessage: "The quota dashboard is part of the Pro plan and isn't included in this workspace's current plan.", reason: "quota dashboard (PRO upsell; moved from /dashboard/quotas)" },
  { pathPrefix: "/operations/analytics", tier: "ENTERPRISE", directAccessPolicy: "notFound", reason: "workspace operational analytics (moved from /admin/platform/analytics)" },
  { pathPrefix: "/operations/automation", tier: "ENTERPRISE", directAccessPolicy: "notFound", reason: "workspace automation rules (moved from /admin/platform/automation)" },
  { pathPrefix: "/operations/reliability", tier: "ENTERPRISE", directAccessPolicy: "notFound", reason: "workspace upload reliability (moved from /admin/platform/reliability)" },
  { pathPrefix: "/operations", tier: "CORE", directAccessPolicy: "allow", reason: "tenant Operations — shared unresolved workspace work; gated on OPERATIONS_VIEW" },
  // CORE alias for the canonical `/trust-center` URL — pinned by the
  // surface-tier wiring test (Phase IA-surface-tier-wiring).
  { pathPrefix: "/trust-center", tier: "CORE", directAccessPolicy: "allow", reason: "trust center" },
  // would silently inherit CORE.
  // placed after it, this rule would never be reached and the delivery log
  // First match wins, and "/settings" matches "/settings/anything" — so
  // ORDERING: this MUST precede the broad "/settings" CORE rule below.
  // PHASE 5 — retargeted with the page. This rule guarded the OUTBOUND
  // DELIVERY LOG, which moved from /notifications to
  // /settings/notifications/deliveries. Left on the old prefix it would have
  // been dead code shadowed by the CORE rule above, and the surface it is
  // supposed to gate would have had no rule at all.
  { pathPrefix: "/settings/notifications/deliveries", tier: "ENTERPRISE", directAccessPolicy: "redirect", redirectTo: "/settings", reason: "outbound delivery log (admin debugging) → /settings for self-serve users" },
  { pathPrefix: "/settings", tier: "CORE", directAccessPolicy: "allow", reason: "unified account settings workspace (/settings — incl. the Security section)" },
  { pathPrefix: "/billing", tier: "CORE", directAccessPolicy: "allow", reason: "billing" },
  // Phase IA-surface-tier-finishing — these surfaces were CORE in the
  // first pass; the GTM brief explicitly excluded them from the
  // normal-user sidebar. They remain reachable for users who NEED them
  // but are PROFESSIONAL/ENTERPRISE-tier so the personal sidebar stays
  // at the 12 items the brief listed:
  //   * `/workspaces`    — workspace switcher belongs to multi-workspace
  //                        users (TEAM+).
  //   * `/notifications` — operators monitor incidents from /inbox; the
  //                        full notifications hub is a PRO surface.
  //   * `/organizations` — visible only to enterprise/TEAM users who
  //                        actually have org memberships to manage.
  //   * `/persona`       — workflow profile picker is a power-user
  //                        affordance — TEAM tier upward.
  // Phase IA-self-serve-simplification — settings-like surfaces.
  // For self-serve plans these belong inside /settings, not as
  // standalone product pages. The bounded redirect targets surface
  // operators inside the canonical Settings location instead of a
  // hard 404.
  // PRO-PW-02 (WS-ENT) — /workspaces is the ACCOUNT-domain workspace list the
  // recovery CTAs and membership emails send people to ("Open your
  // workspaces"). It was tiered ENTERPRISE with a redirect, so every Free /
  // Pro / Team account landed on /collaboration-teams with no explanation.
  // The page carries its own PageRouteGate (admin.teams, account domain) and
  // every /v1/teams call is gated by the API.
  { pathPrefix: "/workspaces", tier: "CORE", directAccessPolicy: "allow", reason: "account-domain workspace list and switcher (PRO-PW-02)" },
  // Phase IA-surface-tier-pricing — Organizations are ENTERPRISE_ONLY
  // per the pricing page. Self-serve TEAM users manage collaboration
  // through /teams; the Organizations entity (departments, governance,
  // delegated admin, access reviews) is reserved for the sales-led
  // enterprise plan. Direct URL returns 404 — no upsell, the surface
  // simply does not exist for self-serve plans.
  // PHASE 13 (NEW-063) — the tier stays ENTERPRISE; the DIRECT-ACCESS answer
  // does not.
  //
  // The `notFound` policy above contradicted a later correction the product
  // made in two other places and never propagated here:
  //
  //   * `routeRegistry.ts` (12B correction, above ENTERPRISE_ONLY_ROUTE_IDS):
  //     "the organizations LIST + member-safe DETAIL are MEMBERSHIP-gated, not
  //     enterprise-workspace-gated — a FREE-plan personal user with an ACTIVE
  //     org membership must reach their org list even while their ACTIVE
  //     workspace is personal". `account.organizations` accordingly declares
  //     `requiredCapabilities: []`.
  //   * `lib/navigation/accountMenu.ts` (account-menu refactor 2026-07-21):
  //     "Organization settings" is offered when `activeOrganizations.length > 0
  //     && routeLoads("account.organizations")` — membership, never plan.
  //
  // `isEnterpriseWorkspace` is derived from the ACTIVE WORKSPACE's plan, so an
  // ORG_OWNER whose active space is their Personal Space is out of tier — and
  // `SurfaceGate` 404'd them on the very link the account menu had just shown
  // them. Same shape as NEW-033: a working navigation item that always lands on
  // a dead end.
  //
  // `allow` is the narrowest correction available. The tier is UNCHANGED, so
  // nothing about visibility moves: `canAccessSurface("/organizations")` still
  // answers false for self-serve plans and the surface stays out of nav, the
  // command palette and All Tools, exactly as the pricing intent requires. Only
  // the direct-URL denial is withdrawn, and what replaces it is stronger than a
  // client-side guess: `PageRouteGate` still resolves `account.organizations` /
  // `account.organization-detail`, every ADMIN surface beneath the detail stays
  // in ENTERPRISE_ONLY_ROUTE_IDS, and the org routes themselves refuse a
  // non-member server-side. A user with no membership reaches an empty list.
  { pathPrefix: "/organizations", tier: "ENTERPRISE", directAccessPolicy: "allow", reason: "Organizations entity — membership-gated (12B correction); nav visibility stays ENTERPRISE" },
  // F-21 — these two rules moved with their pages (Phase R7.5): keyed to the
  // retired /dashboard/* URLs, which next.config.js 308-redirects, they never
  // matched, and the live /operations/* pages fell to the CORE /operations
  // prefix below, so Free and PAYG accounts loaded both. The pages now wrap
  // SurfaceGate; first match wins, so these precede /operations.

  // ---------------------------------------------------------------------
  // PROFESSIONAL — surfaces appropriate for PRO / TEAM plans.
  // Hidden on FREE/PAYG by default; direct URL → redirect /home.
  //
  // Phase IA-self-serve-simplification — the formerly-PROFESSIONAL
  // surfaces below (exchange / integrations / workflows /
  // communications / collaboration / evidence-lifecycle / packaging)
  // moved to ENTERPRISE. They are not packaged for self-serve plans
  // and confuse the simplified product. See the ENTERPRISE section
  // below for their rules.
  // ---------------------------------------------------------------------

  // ---------------------------------------------------------------------
  // ENTERPRISE — only visible / accessible to enterprise workspaces OR
  // users with the explicit role. Direct URL → 404 (the surface does
  // not exist for this user, full stop).
  // ---------------------------------------------------------------------

  // Phase IA-self-serve-simplification — advanced professional surfaces.
  // These were tier=PROFESSIONAL in an earlier pass but the GTM brief
  // pulled them out of self-serve packaging. They are now ENTERPRISE
  // until each one is product-ready as a polished self-serve surface.
  // Per-rule redirect targets land the user on the closest self-serve
  // equivalent so they're never lost.
  { pathPrefix: "/collaboration", tier: "ENTERPRISE", directAccessPolicy: "redirect", redirectTo: "/notifications", reason: "collaboration legacy → /notifications" },
  { pathPrefix: "/evidence-lifecycle", tier: "ENTERPRISE", directAccessPolicy: "redirect", redirectTo: "/evidence", reason: "evidence lifecycle → /evidence (self-serve)" },
  { pathPrefix: "/exchange", tier: "ENTERPRISE", directAccessPolicy: "redirect", redirectTo: "/reports", reason: "exchange → /reports (self-serve uses Reports for share/export)" },
  { pathPrefix: "/integrations", tier: "ENTERPRISE", directAccessPolicy: "notFound", reason: "API keys + webhooks (ENTERPRISE until packaged)" },
  { pathPrefix: "/workflows", tier: "ENTERPRISE", directAccessPolicy: "notFound", reason: "workflow templates (ENTERPRISE until simplified templates ship)" },
  { pathPrefix: "/communications", tier: "ENTERPRISE", directAccessPolicy: "notFound", reason: "communications hub (ENTERPRISE/ops)" },
  { pathPrefix: "/packaging", tier: "ENTERPRISE", directAccessPolicy: "notFound", reason: "packaging entitlement admin (INTERNAL/ENTERPRISE)" },

  // Reviewer Operations
  //
  // MEMBERS AUDIT ENT-01 (2026-10-25) — the reviewer OPERATIONS surfaces
  // (console, queue, escalations, SLA, the per-workflow inspector) follow the
  // server's `reviewerOperationsIncluded` answer — the same review capability
  // ladder every `/v1/reviewer-ops/*` route enforces — not "is this an
  // Enterprise workspace". TEAM sells them on the Personal Workspace it lives
  // on; PRO does not. The advanced review surfaces below stay ENTERPRISE.
  { pathPrefix: "/review", exact: true, tier: "ENTERPRISE", entitlementRouteId: "workspace.review", directAccessPolicy: "forbidden", forbiddenMessage: "The reviewer console is part of the Team plan and above. Record-level review stays on each record's Review tab.", reason: "reviewer console (per reviewerOperationsIncluded)" },
  { pathPrefix: "/review/operations", tier: "ENTERPRISE", entitlementRouteId: "review.operations", directAccessPolicy: "forbidden", forbiddenMessage: "Reviewer operations are part of the Team plan and above.", reason: "reviewer operations (per reviewerOperationsIncluded)" },
  { pathPrefix: "/review/queues", tier: "ENTERPRISE", entitlementRouteId: "workspace.review_queues", directAccessPolicy: "forbidden", forbiddenMessage: "Review queues are part of the Team plan and above. Submissions can be reviewed from each evidence request.", reason: "review queues (per reviewerOperationsIncluded)" },
  { pathPrefix: "/review-operations", tier: "ENTERPRISE", entitlementRouteId: "review.queue", directAccessPolicy: "forbidden", forbiddenMessage: "Reviewer operations are part of the Team plan and above.", reason: "reviewer operations (per reviewerOperationsIncluded)" },
  { pathPrefix: "/reviewer-ops", tier: "ENTERPRISE", entitlementRouteId: "review.queue", directAccessPolicy: "forbidden", forbiddenMessage: "Reviewer operations are part of the Team plan and above.", reason: "reviewer ops console (per reviewerOperationsIncluded)" },
  // PRO-R2-06 (WS-ENT) — one review ladder for API and web. The reviewer
  // workspace, coding schemas, QC, disagreements and reviewer metrics are
  // served by the API to TEAM (REVIEW_TASKS_AND_QUEUES → reviewQueuesIncluded);
  // External Review is PRO and above (externalReviewIncluded). A plan that
  // does not include a Review surface is told so with a plan refusal
  // (forbidden), not a 404 that reads as a broken link.
  { pathPrefix: "/review/workspace", tier: "ENTERPRISE", entitlementRouteId: "workspace.review_workspace", directAccessPolicy: "forbidden", forbiddenMessage: "The reviewer workspace is part of the Team plan and above.", reason: "reviewer workspace (per reviewQueuesIncluded)" },
  { pathPrefix: "/review/schemas", tier: "ENTERPRISE", entitlementRouteId: "workspace.coding_schemas", directAccessPolicy: "forbidden", forbiddenMessage: "Review templates are part of the Team plan and above.", reason: "coding schemas (per reviewQueuesIncluded)" },
  { pathPrefix: "/review/qc", tier: "ENTERPRISE", entitlementRouteId: "workspace.review_qc", directAccessPolicy: "forbidden", forbiddenMessage: "Quality control sampling is part of the Team plan and above.", reason: "QC (per reviewQueuesIncluded)" },
  { pathPrefix: "/review/disagreements", tier: "ENTERPRISE", entitlementRouteId: "workspace.review_disagreements", directAccessPolicy: "forbidden", forbiddenMessage: "Reviewer disagreements are part of the Team plan and above.", reason: "disagreements (per reviewQueuesIncluded)" },
  { pathPrefix: "/review/metrics", tier: "ENTERPRISE", entitlementRouteId: "workspace.review_metrics", directAccessPolicy: "forbidden", forbiddenMessage: "Reviewer metrics are part of the Team plan and above.", reason: "reviewer metrics (per reviewQueuesIncluded)" },
  { pathPrefix: "/review/external", tier: "ENTERPRISE", entitlementRouteId: "workspace.review_external", directAccessPolicy: "forbidden", forbiddenMessage: "External Review is part of the Pro plan and above.", reason: "external review (per externalReviewIncluded)" },
  // T-125 — `/review/queues` follows `workspace.review_queues`
  // (reviewQueuesIncluded, REVIEW_TASKS_AND_QUEUES); it used to read
  // reviewerOperationsIncluded here while the registry read reviewQueuesIncluded.
  // `/reviewer-ops` (inspector, queue, SLA, escalations) and the legacy
  // `/review-operations` prefix follow `review.queue` (reviewerOperationsIncluded).
  // TEAM-SPEC §3 (2026-11-23) — Review settings: the reviewer SLA policy, moved
  // out of the Enterprise /governance/policy page (which keeps its own rule
  // below), plus reviewer criteria and coding schema links. It follows the
  // same reviewer-operations entitlement as the rest of the Review hub, on any
  // workspace kind; the edit form inside is offered only to roles holding
  // governance.policy.manage, and the API enforces that independently.
  { pathPrefix: "/review/settings", tier: "ENTERPRISE", entitlementRouteId: "review.settings", directAccessPolicy: "forbidden", forbiddenMessage: "Review settings are part of the Team plan and above.", reason: "review settings (per reviewerOperationsIncluded)" },
  { pathPrefix: "/reviewer-workspace", tier: "ENTERPRISE", directAccessPolicy: "notFound", reason: "reviewer workspace" },
  { pathPrefix: "/review", tier: "ENTERPRISE", directAccessPolicy: "notFound", reason: "review surfaces" },
  // Free audit B5B-F-205 — one authority for redaction: the server's
  // `planFeatures.redactionIncluded` (resolveEntitlement(FEATURE_REDACTION))
  // decides wherever the envelope carries it; an older API that does not
  // project it leaves the ENTERPRISE tier as the fail-closed fallback.
  // T-125 — that authority is the registry entry's requiredPlanFeature /
  // readRetainedPlanFeature, which this rule now follows.
  { pathPrefix: "/redaction", tier: "ENTERPRISE", entitlementRouteId: "workspace.review_redaction", directAccessPolicy: "notFound", reason: "redaction platform (per redactionIncluded; read-only per redactionReadRetained after a lapse)" },

  // Governance / Compliance
  { pathPrefix: "/governance-platform", tier: "ENTERPRISE", directAccessPolicy: "notFound", reason: "governance platform (org admin)" },
  { pathPrefix: "/governance", tier: "ENTERPRISE", directAccessPolicy: "notFound", reason: "governance lifecycle + policy" },
  // Phase 1 (leakage fix) — Audit / Compliance transparency center. This
  // route (id `workspace.audit_transparency`) was previously unclassified
  // and fell through to the CORE default, so a FREE/PRO user could reach
  // the org-activity audit surface via Command Palette / All Tools /
  // direct URL. Audit is an ENTERPRISE compliance surface (sibling of
  // /governance, /executive, /budget-center) and must never appear for
  // self-serve plans.
  { pathPrefix: "/audit-transparency", tier: "ENTERPRISE", directAccessPolicy: "notFound", reason: "audit / compliance transparency center (ENTERPRISE)" },

  // Enterprise Identity / Admin
  // Phase IA-surface-tier-pricing — explicit admin/organizations entry
  // BEFORE the generic /admin prefix so the bound is unambiguous
  // (first-match-wins). All three variants 404 for non-enterprise.
  { pathPrefix: "/admin/organizations", tier: "ENTERPRISE", directAccessPolicy: "notFound", reason: "admin organizations console (ENTERPRISE_ONLY)" },
  { pathPrefix: "/admin", tier: "ENTERPRISE", directAccessPolicy: "notFound", reason: "admin surface (org admin / platform admin entry)" },
  { pathPrefix: "/organization-admin", tier: "ENTERPRISE", directAccessPolicy: "notFound", reason: "organization admin (ENTERPRISE_ONLY)" },
  { pathPrefix: "/security-center", tier: "ENTERPRISE", directAccessPolicy: "notFound", reason: "security center (admin form). Personal security lives in /settings#security (CORE)" },
  { pathPrefix: "/identity-security", tier: "ENTERPRISE", directAccessPolicy: "notFound", reason: "identity security ops" },

  // Enterprise Analytics / Ops
  { pathPrefix: "/executive", tier: "ENTERPRISE", directAccessPolicy: "notFound", reason: "executive dashboard" },
  { pathPrefix: "/intelligence-quality", tier: "ENTERPRISE", directAccessPolicy: "notFound", reason: "intelligence quality" },
  { pathPrefix: "/intelligence", tier: "ENTERPRISE", directAccessPolicy: "notFound", reason: "intelligence enterprise layer" },
  { pathPrefix: "/budget-center", tier: "ENTERPRISE", directAccessPolicy: "notFound", reason: "intelligence budget center" },

  // Investigation Power Tools
  { pathPrefix: "/investigation", tier: "ENTERPRISE", directAccessPolicy: "notFound", reason: "investigation graph/timeline/relationships" },

  // ---------------------------------------------------------------------
  // INTERNAL — platform-admin / debug. Never visible to workspace
  // users regardless of plan. Direct URL → 404.
  // ---------------------------------------------------------------------
  { pathPrefix: "/tools", tier: "INTERNAL", directAccessPolicy: "notFound", reason: "All Tools — internal/debug catalog" },
  { pathPrefix: "/ops", tier: "INTERNAL", directAccessPolicy: "notFound", reason: "platform ops console" },
  // B2A-F-15 (Free-user audit 0ea0) — the INTERNAL "/platform" rule was
  // removed: no internal console lives there any more, and `app/platform` is
  // the PUBLIC marketing overview, which this rule 404'd for signed-out
  // visitors on the app host. Internal consoles are /ops and /admin/platform/*.
];

// =============================================================================
// Plan / role membership in each tier
// =============================================================================

/**
 * Which tiers does a given plan unlock? Used by `canAccessSurface`.
 *
 *   FREE       — CORE only (the simple onboarding experience).
 *   PAYG       — CORE only.
 *   PRO        — CORE + PROFESSIONAL.
 *   TEAM       — CORE + PROFESSIONAL + (some) ENTERPRISE flags via the
 *                explicit role gate; the plan alone does NOT unlock
 *                ENTERPRISE — the workspace must be enterprise OR the
 *                user must hold the per-surface role.
 *
 * INTERNAL is NEVER unlocked by plan — only by `isPlatformAdmin`.
 */
// PHASE 12B Track 1A — tiersAllowedByPlan (the client raw-plan tier authority)
// was DELETED. PROFESSIONAL visibility is the SERVER-projected
// planFeatures.professionalSurfacesIncluded (commercial-catalog-derived);
// ENTERPRISE is the server isEnterpriseWorkspace flag; INTERNAL is
// isPlatformAdmin. The frontend never derives a tier from a plan name.

// PHASE 12 POINT 4 STEP 1 — `rolesUnlockingEnterprise` was DELETED.
//
// It was the last role-shaped tier authority in the frontend. After the
// Phase IA-surface-tier-correction narrowing it ignored its `role`
// argument entirely and returned `isPlatformAdmin`, so it had no
// production caller: `lib/surface/access.ts` referenced it only with a
// `void` statement to keep the import lint-clean. The ENTERPRISE branch
// reads the SERVER-projected `isPlatformAdmin` / `isEnterpriseWorkspace`
// flags directly and is the single decision point.
//
// The invariant it used to encode ("no workspace role unlocks ENTERPRISE
// on its own") is now proven behaviourally against `canAccessSurface` /
// `getDirectAccessDecision` for every role in `WORKSPACE_ROLES`, in
// services/api/test/phase-ia-surface-tier.test.ts Section K.

// =============================================================================
// Path lookup
// =============================================================================

/**
 * Match a pathname against the rule table. Returns the first matching
 * rule. Path-segment boundary aware: `/foo` matches `/foo` and `/foo/x`
 * but NOT `/foobar`. Unmatched paths fall through to the CORE default.
 */
export function findSurfaceTierRule(
  pathname: string,
): SurfaceTierRule | null {
  // Normalize trailing slash so `/capture/` matches the `/capture`
  // pattern.
  const p = pathname.endsWith("/") && pathname.length > 1
    ? pathname.slice(0, -1)
    : pathname;
  for (const rule of SURFACE_TIER_RULES) {
    if (p === rule.pathPrefix) return rule;
    if (!rule.exact && p.startsWith(rule.pathPrefix + "/")) return rule;
  }
  return null;
}

/** Convenience: tier for a path, defaulting to CORE on no match. */
export function getSurfaceTier(pathname: string): SurfaceTier {
  return findSurfaceTierRule(pathname)?.tier ?? "CORE";
}

/**
 * Convenience: direct-access policy for a path, defaulting to "allow"
 * on no match.
 */
export function getDirectAccessPolicy(pathname: string): DirectAccessPolicy {
  return findSurfaceTierRule(pathname)?.directAccessPolicy ?? "allow";
}
