"use client";
import { useBusinessCopy as useExpansionCopy } from "../../lib/business-copy/use-business-copy";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Bell,
  Building2,
  ChevronDown,
  CreditCard,
  HelpCircle,
  LogOut,
  Menu,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  UserCircle,
  Users,
  X,
  type LucideProps,
} from "lucide-react";
import type { ForwardRefExoticComponent, RefAttributes } from "react";
import { fillCopy } from "@proovra/shared/i18n";

import { useT, type TranslationKey } from "../../app/providers";

import { LanguageSwitcher } from "../language-switcher";
import { NotificationBell } from "./NotificationBell";
import { useMenuButtonKeyboard } from "../app-primitives/useMenuButtonKeyboard";
import { GlobalRuntimeIndicator } from "../operational";
import { usePlatformContext } from "../../lib/platform-context";
import {
  readsNothing,
  resolveRuntimeReadAccess,
} from "../../lib/platform-context/runtimeReadAccess";
// P3 domain remediation (2026-07-21) — tenant-boundary switch safety.
import { getDirtyWorkLabels } from "../../lib/platform-context/dirtyWorkRegistry";
import { describeActiveWorkspace } from "../../lib/platform-context/workspaceLabel";
import { isRecordScopedPath } from "../../lib/navigation/record-scoped-routes";
import {
  resolveAccountMenu,
  type AccountMenuIconKey,
  type AccountMenuWorkspaceOption,
} from "../../lib/navigation/accountMenu";

// Record-scoped routes that may not exist / not be authorized in the target
// workspace. After a successful switch we land on the safe default instead
// of leaving a stale cross-tenant record on screen.
// B2A-F-13 — no longer a hand-written regex of eight families: every dynamic
// route of the app tree is classified in lib/navigation/record-scoped-routes
// (a test fails on an unclassified one).
const RECORD_SCOPED_ROUTE = { test: (pathname: string) => isRecordScopedPath(pathname) };

type LucideIcon = ForwardRefExoticComponent<
  Omit<LucideProps, "ref"> & RefAttributes<SVGSVGElement>
>;

const ACCOUNT_MENU_ICONS: Record<AccountMenuIconKey, LucideIcon> = {
  settings: Settings,
  security: ShieldCheck,
  notifications: Bell,
  billing: CreditCard,
  organization: Building2,
  platformAdmin: ShieldCheck,
  help: HelpCircle,
};

function AccountMenuIcon({ iconKey }: { iconKey: AccountMenuIconKey }) {
  const Icon = ACCOUNT_MENU_ICONS[iconKey] ?? Settings;
  return <Icon size={16} strokeWidth={1.9} />;
}

/**
 * B2A-F-12 — the toolbar in the reader's language. Menu labels come from the
 * canonical resolver (lib/navigation/accountMenu) as English data; they are
 * translated here by item id and keep their English source otherwise.
 */
type ToolbarT = (key: TranslationKey) => string;

const MENU_ITEM_KEY: Record<string, TranslationKey> = {
  "account.settings": "shellMenuSettings",
  "account.billing": "shellMenuBilling",
  "account.organizations": "shellMenuOrganizations",
  "platform.admin": "shellMenuPlatformAdmin",
  "account.help": "shellMenuHelp",
};

function menuItemLabel(t: ToolbarT, item: { id: string; label: string }): string {
  const key = MENU_ITEM_KEY[item.id];
  return (key && t(key)) || item.label;
}

function getUserDisplayName(
  envelope: ReturnType<typeof usePlatformContext>["envelope"],
  fallback = "Account",
) {
  const user = envelope?.user;
  const fullName = [user?.firstName, user?.lastName]
    .filter(Boolean)
    .join(" ")
    .trim();

  return fullName || user?.displayName || user?.email || fallback;
}

function getInitials(
  envelope: ReturnType<typeof usePlatformContext>["envelope"],
) {
  const name = getUserDisplayName(envelope);
  const parts = name.split(/[.\s@_-]+/).filter(Boolean);

  return (
    parts
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join("") || "P"
  );
}

function getWorkspaceLabels(
  envelope: ReturnType<typeof usePlatformContext>["envelope"],
  state: ReturnType<typeof usePlatformContext>["state"],
  t: ToolbarT,
): { name: string; scopeLine: string } {
  if (!envelope) {
    if (state.name === "LOADING_CONTEXT") {
      return { name: t("shellLoadingWorkspace"), scopeLine: t("shellResolving") };
    }

    if (state.name === "FAILED") {
      return { name: t("shellWorkspaceUnavailable"), scopeLine: t("shellTapToRetry") };
    }

    return { name: t("shellWorkspace"), scopeLine: t("shellLoading") };
  }

  const active = envelope.activeSpace;

  if (active) {
    if (active.type === "PERSONAL") {
      // AUD-0047 — a Pro/Team workspace the actor JOINED is PERSONAL too; it
      // carries its own name and the actor's real role from the server.
      if (active.shared) {
        return {
          name: active.displayName,
          scopeLine: active.roleLabel
            ? fillCopy(t("shellSharedWithYouRole"), { role: active.roleLabel })
            : t("shellSharedWithYou"),
        };
      }
      // T-115 — the caller's own workspace on a collaboration plan with other
      // members is a Team workspace, not "Personal Space": its own name, and
      // the kind and role once (lib/platform-context/workspaceLabel.ts).
      const described = describeActiveWorkspace(envelope);
      if (described.kind === "TEAM_OWNER") {
        return {
          name: described.name ?? described.kindLabel,
          scopeLine: `${described.kindLabel} • ${described.roleLabel ?? "Owner"}`,
        };
      }
      return { name: t("shellPersonalSpace"), scopeLine: t("shellPersonalOwner") };
    }

    return {
      name: active.displayName ?? t("shellOrganizationWorkspace"),
      scopeLine: active.roleLabel
        ? fillCopy(t("shellOrganizationRole"), { role: active.roleLabel })
        : t("shellOrganizationRoleUnavailable"),
    };
  }

  return { name: t("shellPersonalSpace"), scopeLine: t("shellPersonalOwner") };
}

// Dispatches Cmd+K (or Ctrl+K on non-mac) so the CommandPalette listener
// picks it up. The palette owns its own state; this trigger stays stateless.
function openCommandPalette() {
  if (typeof window === "undefined") return;
  const isMac =
    typeof navigator !== "undefined" &&
    /Mac|iPod|iPhone|iPad/.test(navigator.platform);
  const event = new KeyboardEvent("keydown", {
    key: "k",
    code: "KeyK",
    metaKey: isMac,
    ctrlKey: !isMac,
    bubbles: true,
  });
  window.dispatchEvent(event);
}

export function AppAccountToolbar({
  onLogout,
  mobileSidebarOpen = false,
  onToggleMobileSidebar,
}: {
  onLogout: () => void;
  mobileSidebarOpen?: boolean;
  onToggleMobileSidebar?: () => void;
}) {
  const expansionCopy = useExpansionCopy();
  const pathname = usePathname();
  const router = useRouter();
  const ctx = usePlatformContext();
  const { envelope, state, switchWorkspace } = ctx;
  const t = useT();
  const displayName = getUserDisplayName(envelope, t("shellAccount"));

  const [accountOpen, setAccountOpen] = useState(false);
  // P4 — the persistent context chip's switcher panel.
  const [switcherOpen, setSwitcherOpen] = useState(false);
  // P3 — a switch blocked by the dirty-work guard awaiting explicit
  // confirmation inside the panel (repo rule: no raw browser confirm dialog).
  const [pendingSwitch, setPendingSwitch] = useState<{
    workspaceId: string;
    dirtyLabels: string[];
  } | null>(null);
  // If a provider avatar URL fails to load (Google may 403 due to
  // referrer, network hiccup, expired signed URL) we fall through to
  // the initials block. The set stores the src that failed so a later
  // re-render with the same URL doesn't retry indefinitely.
  const [brokenAvatarUrls, setBrokenAvatarUrls] = useState<Set<string>>(
    () => new Set(),
  );

  const accountRef = useRef<HTMLDivElement | null>(null);
  const switcherRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!accountRef.current?.contains(event.target as Node)) {
        setAccountOpen(false);
      }
      if (!switcherRef.current?.contains(event.target as Node)) {
        setSwitcherOpen(false);
      }
    };

    document.addEventListener("pointerdown", onPointerDown);

    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, []);

  useEffect(() => {
    setAccountOpen(false);
    setSwitcherOpen(false);
  }, [pathname]);

  const isPlatformAdmin = envelope?.platform.isPlatformAdmin === true;

  const organizationTeamId =
    envelope?.activeSpace?.type === "ORGANIZATION"
      ? envelope.activeSpace.id
      : null;
  /*
   * THE OPERATOR PILL IS FOR ACTORS WHO CAN READ OPERATIONS — AND IT IS THE
   * ONLY STATUS CONTROL THE SHELL MOUNTS.
   *
   * It was mounted for every member of an organization workspace. For a
   * member without operational read access every source is gated off, so the
   * pill sat at "Status pending" forever.
   *
   * SHELL BOUNDARY (2026-09-28) — everyone else used to get
   * `ServiceStatusIndicator`, which polled `/v1/runtime/status` for EVERY
   * context with no gate at all: missing envelope, suspended account, a
   * mismatched workspace, Personal Free/Pro, a withheld capability, a
   * platform administrator with no membership. `resolveRuntimeReadAccess`
   * is the one predicate the shell asks before reading runtime, and it
   * grants `readiness` only with OPERATIONS_VIEW; the indicator bypassed it
   * (operations-shell-boundary.spec.ts counts exactly that request). A
   * refused context now makes ZERO shell runtime requests. Service impact for
   * a non-operator is said beside the action it affects
   * (`RuntimeStatusBanner`), which is not shell chrome.
   */
  const runtimeTeamId = useMemo(
    () =>
      organizationTeamId &&
      !readsNothing(resolveRuntimeReadAccess({ envelope, teamId: organizationTeamId }))
        ? organizationTeamId
        : null,
    [envelope, organizationTeamId],
  );

  const { name: workspaceName, scopeLine } = getWorkspaceLabels(
    envelope,
    state,
    t,
  );
  const activeSpace = envelope?.activeSpace ?? null;

  // ---------------------------------------------------------------------------
  // The single canonical resolver decides EVERY account-menu item (links,
  // switcher options, org-settings visibility, support). The component below
  // is a pure renderer — it holds no visibility logic of its own.
  // ---------------------------------------------------------------------------
  const menu = useMemo(
    () =>
      resolveAccountMenu({
        capabilities: envelope?.capabilities ?? {},
        isPlatformAdmin: envelope?.platform.isPlatformAdmin === true,
        activeSpace: envelope?.activeSpace
          ? { type: envelope.activeSpace.type, id: envelope.activeSpace.id }
          : null,
        personalSpace: envelope?.personalSpace
          ? {
              id: envelope.personalSpace.id,
              status: envelope.personalSpace.status,
            }
          : null,
        organizations: envelope?.organizations ?? [],
        accountPlan: envelope?.account?.accountPlan ?? null,
        // P3 — server-authorized grouped options (Personal / Your
        // workspaces / Organizations).
        contextOptions: envelope?.contextOptions ?? null,
        // PHASE 10 §13.2 STEP 6 (2026-07-23) — hides the Personal Space
        // switcher entry for a managed enterprise identity (client-hiding
        // signal only; the server independently denies the switch).
        personalSpaceAllowed: envelope?.personalSpaceAllowed,
        // OA-25 — presentation only: marks the Platform admin item
        // "verification required"; it never grants the item.
        platformAdminVerification: envelope?.platform.adminSessionVerification ?? null,
      }),
    [
      envelope?.capabilities,
      envelope?.platform.isPlatformAdmin,
      envelope?.platform.adminSessionVerification,
      envelope?.activeSpace,
      envelope?.personalSpace,
      envelope?.organizations,
      envelope?.account?.accountPlan,
      envelope?.contextOptions,
      envelope?.personalSpaceAllowed,
    ],
  );

  const handleSearchClick = useCallback(() => {
    openCommandPalette();
  }, []);

  // P3 — the actual switch mutation + safe landing (invoked only after the
  // dirty-work guard has been satisfied).
  const performSwitch = useCallback(
    (workspaceId: string) => {
      setAccountOpen(false);
      setSwitcherOpen(false);
      setPendingSwitch(null);
      void switchWorkspace(workspaceId).then(() => {
        // SAFE LANDING: a record-scoped route may not exist / not be
        // authorized in the target workspace — never leave a stale
        // cross-tenant record visible. Land on the workspace home.
        if (RECORD_SCOPED_ROUTE.test(window.location.pathname)) {
          router.push("/home");
        }
      });
    },
    [switchWorkspace, router],
  );

  const handleSwitchWorkspace = useCallback(
    (workspaceId: string) => {
      // P3 — tenant-boundary transition safety. DIRTY-WORK GUARD: unsaved
      // workspace-scoped work must never silently carry into another
      // workspace. When dirty state exists, the panel renders an explicit
      // in-panel confirmation naming the work (no raw browser confirm dialog —
      // repo accessibility rule); cancel aborts the switch.
      const dirty = getDirtyWorkLabels();
      if (dirty.length > 0) {
        setPendingSwitch({ workspaceId, dirtyLabels: dirty });
        setSwitcherOpen(true);
        return;
      }
      performSwitch(workspaceId);
    },
    [performSwitch],
  );

  const openSwitcher = useCallback(() => {
    setAccountOpen(false);
    setPendingSwitch(null);
    setSwitcherOpen((prev) => !prev);
  }, []);

  // AUD-0064 — both header menus declare aria-haspopup="menu", so both keep
  // the menu-button keyboard contract: Enter/Space/ArrowDown open and focus
  // the first item, arrows/Home/End move, Escape returns to the trigger.
  const setSwitcherOpenFromKeys = useCallback((next: boolean) => {
    if (next) {
      setAccountOpen(false);
      setPendingSwitch(null);
    }
    setSwitcherOpen(next);
  }, []);
  const switcherKeys = useMenuButtonKeyboard({
    open: switcherOpen,
    setOpen: setSwitcherOpenFromKeys,
  });
  const setAccountOpenFromKeys = useCallback((next: boolean) => {
    if (next) setSwitcherOpen(false);
    setAccountOpen(next);
  }, []);
  const accountKeys = useMenuButtonKeyboard({
    open: accountOpen,
    setOpen: setAccountOpenFromKeys,
  });

  const isMac =
    typeof navigator !== "undefined" &&
    /Mac|iPod|iPhone|iPad/.test(navigator.platform);

  const showSwitcher = menu.workspaces.total > 0;

  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="app-account-toolbar" data-app-account-toolbar>
      <div className="app-account-toolbar-inner">
        <div className="app-header-zone-left">
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            type="button"
            className="app-account-toolbar-mobile-menu"
            onClick={onToggleMobileSidebar}
            aria-label={expansionCopy.text(mobileSidebarOpen ? t("shellCloseNavigation") : t("shellOpenNavigation"))}
            /* The STATE, exposed. The label changed between "Open" and
               "Close" and nothing announced the panel as expanded, so a
               screen-reader user could not tell whether pressing it would
               open or close without pressing it. */
            aria-expanded={mobileSidebarOpen}
            aria-controls="app-mobile-drawer"
          >
            {expansionCopy.text(mobileSidebarOpen ? <X size={20} /> : <Menu size={20} />)}
          </button>

          {/* Phase HEADER-CLEAN — the global header no longer renders
              page titles or breadcrumbs. Each page owns its own identity
              (e.g. the Home greeting). The header stays clean: search,
              notifications, language, account. */}
        </div>

        <div className="app-header-zone-center">
          <button
            type="button"
            className="app-header-search"
            onClick={handleSearchClick}
            // B2A-F-19 — the palette lists pages, not records: the label says so.
            aria-label={expansionCopy.text(t("shellOpenCommandPalette"))}
            data-app-header-search
          >
            <Search size={16} strokeWidth={1.9} />
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-header-search-text">
              {expansionCopy.text(t("shellJumpToPage"))}
            </span>
            <kbd className="app-header-search-kbd" aria-hidden="true">
              {expansionCopy.text(isMac ? "⌘" : "Ctrl")}
              <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("K")}</span>
            </kbd>
          </button>
        </div>

        <div className="app-header-zone-right">
          {/* Free audit F-10 — not offered where the ACTIVE workspace's plan
              excludes cases (server-projected; unknown keeps it). */}
          {expansionCopy.text(ctx.envelope?.planFeatures?.casesIncluded === false ? null : (
            <Link
              href="/cases"
              className="app-header-primary-action"
              data-app-header-primary-action
            >
              <Plus size={16} strokeWidth={2} />
              <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(t("shellNewCase"))}</span>
            </Link>
          ))}

          <span className="app-header-divider" aria-hidden="true" />

          {/* ONE global status control, for operators only: the operational
              pill (service impact + their incidents + escalations). A context
              the runtime gate refuses mounts nothing — no request, no wrapper,
              no gap. */}
          {expansionCopy.text(runtimeTeamId ? (
            <div
              className="app-topbar-v2-runtime"
              data-app-topbar-runtime
              aria-label={expansionCopy.text(t("shellSystemStatus"))}
            >
              <GlobalRuntimeIndicator teamId={runtimeTeamId} />
            </div>
          ) : null)}

          <NotificationBell />

          <div className="app-topbar-v2-language" aria-label={expansionCopy.text(t("shellLanguage"))}>
            <LanguageSwitcher />
          </div>

          <span className="app-header-divider" aria-hidden="true" />

          {/* ------------------------------------------------------------------
              P4 — PERSISTENT ACTIVE-CONTEXT CHIP. For an evidence platform
              the operating tenant must be unmistakable BEFORE custody-
              sensitive actions — always visible, never hidden inside the
              avatar menu. Opens the ONE canonical switcher panel (Personal /
              Your workspaces / Organizations), server-authorized options
              only. The account menu's "Switch workspace" action opens this
              same panel — one resolver, one panel, two triggers.
             ------------------------------------------------------------------ */}
          <div
            className="app-topbar-v2-workspace"
            data-app-context-chip
            data-platform-state={state.name}
            ref={switcherRef}
            onBlur={switcherKeys.onRootBlur}
          >
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              ref={switcherKeys.triggerRef}
              type="button"
              className={`app-topbar-v2-workspace-button ${
                switcherOpen ? "is-open" : ""
              }`}
              onClick={openSwitcher}
              onKeyDown={switcherKeys.onTriggerKeyDown}
              onKeyUp={switcherKeys.onTriggerKeyUp}
              aria-haspopup="menu"
              aria-expanded={switcherOpen}
              aria-label={expansionCopy.text(fillCopy(t("shellActiveWorkspaceAria"), { name: workspaceName }))}
            >
              <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-topbar-v2-workspace-icon" aria-hidden="true">
                {expansionCopy.text(activeSpace?.type === "PERSONAL" && activeSpace.shared ? (
                  <Users size={16} strokeWidth={1.9} />
                ) : activeSpace?.type === "PERSONAL" ? (
                  <UserCircle size={16} strokeWidth={1.9} />
                ) : (
                  <Building2 size={16} strokeWidth={1.9} />
                ))}
              </span>
              <div className="app-topbar-v2-workspace-copy">
                <strong data-context-chip-name>{workspaceName}</strong>
                <span data-context-chip-scope-line>{scopeLine}</span>
              </div>
              {expansionCopy.text(menu.workspaces.total > 1 ? (
                <ChevronDown size={14} strokeWidth={1.9} />
              ) : null)}
            </button>

            {switcherOpen ? (
              <div
                ref={switcherKeys.menuRef}
                className="app-topbar-v2-workspace-menu"
                role="menu"
                aria-label={expansionCopy.text(t("shellSwitchWorkspace"))}
                onKeyDown={switcherKeys.onMenuKeyDown}
                data-app-context-switcher
              >
                <div className="app-topbar-v2-workspace-menu-header">
                  <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(t("shellSwitchWorkspace"))}</strong>
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-context-switcher-count>
                    {expansionCopy.text(menu.workspaces.total <= 1
                      ? t("shellOnlyPersonalSpace")
                      : fillCopy(t("shellWorkspaceCount"), { count: menu.workspaces.total }))}
                  </span>
                </div>

                {/* P3 — dirty-work confirmation (in-panel, accessible; the
                    repo bans raw browser confirm dialogs). Names the unsaved work
                    that would be left behind in the CURRENT workspace. */}
                {pendingSwitch ? (
                  <div
                    className="app-topbar-v2-workspace-menu-degraded"
                    role="alertdialog"
                    aria-label={expansionCopy.text(t("shellUnsavedWorkWarning"))}
                    data-context-switch-confirm
                  >
                    <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(fillCopy(t("shellUnsavedWorkIn"), { name: workspaceName }))}</strong>
                    {expansionCopy.text(pendingSwitch.dirtyLabels.map((label) => (
                      <div key={label}>{expansionCopy.text("• ")}{label}</div>
                    )))}
                    <div style={{ marginTop: 6, display: "flex", gap: 8 }}>
                      <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                        type="button"
                        onClick={() => performSwitch(pendingSwitch.workspaceId)}
                        data-context-switch-confirm-proceed
                      >
                        {expansionCopy.text(t("shellSwitchAnyway"))}
                      </button>
                      <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                        type="button"
                        onClick={() => setPendingSwitch(null)}
                        data-context-switch-confirm-cancel
                      >
                        {expansionCopy.text(t("shellStayHere"))}
                      </button>
                    </div>
                  </div>
                ) : null}

                {/* EMPTY STATE — a context menu that resolves to no personal
                    space, no owned workspace and no organization must say so
                    rather than open a blank panel. Restored here (the shared
                    shell authority) rather than at any one route. */}
                {expansionCopy.text(!menu.workspaces.personal &&
                menu.workspaces.owned.length === 0 &&
                menu.workspaces.shared.length === 0 &&
                menu.workspaces.organizations.length === 0 ? (
                  <div
                    className="app-topbar-v2-workspace-menu-empty"
                    data-context-group="EMPTY"
                    role="status"
                  >
                    {expansionCopy.text(t("shellNoWorkspaces"))}
                  </div>
                ) : null)}

                {expansionCopy.text(menu.workspaces.personal ? (
                  <div
                    className="app-topbar-v2-workspace-menu-group"
                    data-context-group="PERSONAL"
                  >
                    <div className="app-topbar-v2-workspace-menu-group-label">
                      {expansionCopy.text(t("shellPersonal"))}
                    </div>
                    <SwitcherOption
                      option={menu.workspaces.personal}
                      // The resolver's fixed English name for the personal space.
                      label={expansionCopy.text(t("shellPersonalSpace"))}
                      icon={<UserCircle size={14} strokeWidth={1.9} />}
                      chip={t("shellPersonal")}
                      onSelect={handleSwitchWorkspace}
                    />
                  </div>
                ) : null)}

                {expansionCopy.text(menu.workspaces.owned.length > 0 ? (
                  <div
                    className="app-topbar-v2-workspace-menu-group"
                    data-context-group="OWNED"
                  >
                    <div className="app-topbar-v2-workspace-menu-group-label">
                      {expansionCopy.text(t("shellYourWorkspaces"))}
                    </div>
                    {expansionCopy.text(menu.workspaces.owned.map((w) => (
                      <SwitcherOption
                        key={w.id}
                        option={w}
                        icon={<Users size={14} strokeWidth={1.9} />}
                        chip={t("shellWorkspace")}
                        onSelect={handleSwitchWorkspace}
                      />
                    )))}
                  </div>
                ) : null)}

                {/* AUD-0047 — Pro/Team workspaces the actor joined by
                    invitation. Same option renderer, same switch. */}
                {expansionCopy.text(menu.workspaces.shared.length > 0 ? (
                  <div
                    className="app-topbar-v2-workspace-menu-group"
                    data-context-group="SHARED"
                  >
                    <div className="app-topbar-v2-workspace-menu-group-label">
                      {expansionCopy.text(t("shellSharedWithYou"))}
                    </div>
                    {expansionCopy.text(menu.workspaces.shared.map((w) => (
                      <SwitcherOption
                        key={w.id}
                        option={w}
                        icon={<Users size={14} strokeWidth={1.9} />}
                        chip={w.roleLabel ? formatRoleChip(w.roleLabel) : t("shellShared")}
                        onSelect={handleSwitchWorkspace}
                      />
                    )))}
                  </div>
                ) : null)}

                {expansionCopy.text(menu.workspaces.organizations.map((group) => (
                  <div
                    key={group.organizationId}
                    className="app-topbar-v2-workspace-menu-group"
                    data-context-group="ORGANIZATION"
                    data-context-organization={group.organizationId}
                  >
                    <div className="app-topbar-v2-workspace-menu-group-label">
                      {expansionCopy.text(group.organizationName ?? t("shellOrganizations"))}
                    </div>
                    {expansionCopy.text(group.workspaces.map((w) => (
                      <SwitcherOption
                        key={w.id}
                        option={w}
                        icon={<Building2 size={14} strokeWidth={1.9} />}
                        chip={t("shellOrganization")}
                        onSelect={handleSwitchWorkspace}
                      />
                    )))}
                  </div>
                )))}
              </div>
            ) : null}
          </div>

          {/* ------------------------------------------------------------------
              CANONICAL ACCOUNT MENU — account management only. Context
              switching lives in the persistent chip; the menu links to it.
             ------------------------------------------------------------------ */}
          <div
            className="app-topbar-v2-account"
            data-app-topbar-account
            ref={accountRef}
            onBlur={accountKeys.onRootBlur}
          >
            <button
              ref={accountKeys.triggerRef}
              type="button"
              className={`app-topbar-v2-user ${accountOpen ? "is-open" : ""}`}
              onClick={() => setAccountOpen((prev) => !prev)}
              onKeyDown={accountKeys.onTriggerKeyDown}
              onKeyUp={accountKeys.onTriggerKeyUp}
              aria-haspopup="menu"
              aria-expanded={accountOpen}
            >
              {envelope?.user.avatarUrl &&
              !brokenAvatarUrls.has(envelope.user.avatarUrl) ? (
                <img
                  src={envelope.user.avatarUrl}
                  alt={expansionCopy.text(fillCopy(t("shellAvatarAlt"), { name: displayName }))}
                  className="app-topbar-v2-avatar"
                  referrerPolicy="no-referrer"
                  onError={() => {
                    const url = envelope?.user.avatarUrl;
                    if (!url) return;
                    setBrokenAvatarUrls((prev) => {
                      if (prev.has(url)) return prev;
                      const next = new Set(prev);
                      next.add(url);
                      return next;
                    });
                  }}
                />
              ) : (
                <div
                  className="app-topbar-v2-avatar-fallback"
                  aria-label={expansionCopy.text(fillCopy(t("shellAvatarInitialsAria"), { name: displayName }))}
                >
                  {expansionCopy.text(getInitials(envelope))}
                </div>
              )}

              <div className="app-topbar-v2-user-copy">
                <strong>{displayName}</strong>
                <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>
                  {expansionCopy.text(isPlatformAdmin ? (
                    <>
                      <ShieldCheck size={12} strokeWidth={2} />
                      {expansionCopy.text(t("shellPlatformAdmin"))}
                    </>
                  ) : (
                    t("shellAccount")
                  ))}
                </span>
              </div>

              <ChevronDown size={16} strokeWidth={1.9} />
            </button>

            {accountOpen ? (
              <div
                ref={accountKeys.menuRef}
                className="app-topbar-v2-account-menu"
                role="menu"
                aria-label={expansionCopy.text(t("shellAccount"))}
                onKeyDown={accountKeys.onMenuKeyDown}
                data-app-topbar-account-menu
                data-platform-state={state.name}
              >
                {/* Header — identity + active-workspace badge. */}
                <div className="app-topbar-v2-account-menu-header">
                  <strong>{displayName}</strong>
                  <span>{envelope?.user.email ?? t("shellSignedInAccount")}</span>
                  {expansionCopy.text(activeSpace ? (
                    <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                      data-account-menu-header-workspace
                      className="app-topbar-v2-account-menu-workspace-badge"
                    >
                      {expansionCopy.text(activeSpace.type === "PERSONAL" && activeSpace.shared ? (
                        <Users size={11} strokeWidth={2} />
                      ) : activeSpace.type === "PERSONAL" ? (
                        <UserCircle size={11} strokeWidth={2} />
                      ) : (
                        <Building2 size={11} strokeWidth={2} />
                      ))}
                      {workspaceName}
                    </span>
                  ) : null)}
                </div>

                {/* Section 1 — account management. */}
                {menu.account.length > 0 ? (
                  <div
                    className="app-topbar-v2-account-menu-section"
                    data-account-menu-section="account"
                  >
                    {menu.account.map((item) => (
                      <Link data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                        key={item.id}
                        href={item.href}
                        role="menuitem"
                        onClick={() => setAccountOpen(false)}
                        data-account-menu-item={item.id}
                      >
                        <AccountMenuIcon iconKey={item.iconKey} />
                        {expansionCopy.text(menuItemLabel(t, item))}
                      </Link>
                    ))}
                  </div>
                ) : null}

                {/* Switch workspace — opens the SAME canonical switcher
                    panel the persistent context chip owns (one resolver,
                    one panel, two triggers — never a second implementation). */}
                {expansionCopy.text(showSwitcher ? (
                  <div
                    className="app-topbar-v2-account-menu-section"
                    data-account-menu-section="workspaces"
                  >
                    <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                      type="button"
                      role="menuitem"
                      onClick={openSwitcher}
                      data-account-menu-item="switch-workspace"
                    >
                      <Users size={16} strokeWidth={1.9} />
                      {expansionCopy.text(t("shellSwitchWorkspace"))}
                    </button>
                  </div>
                ) : null)}

                {/* Organization management — member-gated, route-gated. */}
                {menu.organization.length > 0 ? (
                  <div
                    className="app-topbar-v2-account-menu-section"
                    data-account-menu-section="organization"
                  >
                    {menu.organization.map((item) => (
                      <Link data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                        key={item.id}
                        href={item.href}
                        role="menuitem"
                        onClick={() => setAccountOpen(false)}
                        data-account-menu-item={item.id}
                      >
                        <AccountMenuIcon iconKey={item.iconKey} />
                        {expansionCopy.text(menuItemLabel(t, item))}
                      </Link>
                    ))}
                  </div>
                ) : null}

                {/*
                  OA-25 — Platform administration. Its own LABELLED group, so
                  the Platform Control Center is never read as one more row of
                  organization (tenant) administration above it. Rendered only
                  when the resolver returned the item — platform
                  administrators, nobody else.
                */}
                {menu.platform.length > 0 ? (
                  <div
                    className="app-topbar-v2-account-menu-section"
                    data-account-menu-section="platform"
                    role="group"
                    aria-label={expansionCopy.text(t("shellMenuPlatformSection") || "Platform administration")}
                  >
                    {menu.platform.map((item) => {
                      const label = menuItemLabel(t, item);
                      const note = item.state === "VERIFICATION_REQUIRED"
                        ? t("shellMenuVerificationRequired") || item.note || null
                        : null;
                      return (
                        <Link data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                          key={item.id}
                          href={item.href}
                          role="menuitem"
                          onClick={() => setAccountOpen(false)}
                          data-account-menu-item={item.id}
                          data-account-menu-item-state={item.state ?? "READY"}
                          aria-label={expansionCopy.text(note ? `${label}, ${note}` : undefined)}
                        >
                          <AccountMenuIcon iconKey={item.iconKey} />
                          {expansionCopy.text(note ? (
                            /* The state sits UNDER the label. Beside it, in a
                               menu this narrow, both wrapped onto two lines. */
                            <span style={{ display: "grid", minWidth: 0 }}>
                              <span style={{ whiteSpace: "nowrap" }}>{label}</span>
                              <span
                                aria-hidden="true"
                                data-account-menu-item-note
                                style={{
                                  fontSize: 11,
                                  whiteSpace: "nowrap",
                                  color: "var(--app-ink-secondary, #667085)",
                                }}
                              >
                                {note}
                              </span>
                            </span>
                          ) : (
                            label
                          ))}
                        </Link>
                      );
                    })}
                  </div>
                ) : null}

                {/* Support — public, new tab. */}
                <div
                  className="app-topbar-v2-account-menu-section"
                  data-account-menu-section="support"
                >
                  {menu.support.map((item) => (
                    <a data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                      key={item.id}
                      href={item.href}
                      role="menuitem"
                      target={item.external ? "_blank" : undefined}
                      rel={item.external ? "noopener noreferrer" : undefined}
                      onClick={() => setAccountOpen(false)}
                      data-account-menu-item={item.id}
                      aria-label={
                        expansionCopy.text(item.external
                          ? fillCopy(t("shellOpensInNewTab"), { label: menuItemLabel(t, item) })
                          : undefined)
                      }
                    >
                      <AccountMenuIcon iconKey={item.iconKey} />
                      {expansionCopy.text(menuItemLabel(t, item))}
                      {expansionCopy.text(item.external ? (
                        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} aria-hidden="true" style={{ marginInlineStart: "auto" }}>{expansionCopy.text("↗")}</span>
                      ) : null)}
                    </a>
                  ))}
                </div>

                {/* Sign out — a control, not a navigation link. */}
                <div
                  className="app-topbar-v2-account-menu-section"
                  data-account-menu-section="session"
                >
                  <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                    type="button"
                    role="menuitem"
                    onClick={onLogout}
                    className="app-user-menu-signout"
                    data-account-menu-item="signout"
                  >
                    <LogOut size={16} strokeWidth={1.9} />
                    {expansionCopy.text(t("shellSignOut"))}
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

/** AUD-0047 — `MEMBER` → `Member` for the shared-workspace role chip. */
function formatRoleChip(role: string): string {
  const cleaned = role.replace(/_/g, " ").trim();
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1).toLowerCase();
}

/**
 * P4 — one canonical switcher-option renderer shared by every group in the
 * context-switcher panel (Personal / Your workspaces / Shared with you /
 * Organizations).
 */
function SwitcherOption({
  option,
  icon,
  chip,
  label,
  onSelect,
}: {
  option: AccountMenuWorkspaceOption;
  icon: React.ReactNode;
  chip: string;
  /** B2A-F-12 — a translated name for a resolver-fixed label (Personal Space). */
  label?: string;
  onSelect: (workspaceId: string) => void;
}) {
  const expansionCopy = useExpansionCopy();
  return (
    <button data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      type="button"
      role="menuitem"
      onClick={() => onSelect(option.id)}
      className={
        option.active
          ? "app-topbar-v2-workspace-menu-item is-active"
          : "app-topbar-v2-workspace-menu-item"
      }
      data-context-option={option.id}
      data-context-option-kind={option.kind}
      aria-current={option.active ? "true" : undefined}
    >
      {icon}
      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ flex: 1 }}>{expansionCopy.text(label ?? option.label)}</span>
      <small data-workspace-scope-chip={option.kind}>{chip}</small>
    </button>
  );
}
