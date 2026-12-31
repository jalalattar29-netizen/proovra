import { useMobileCopy } from "../../src/mobile-copy";
/**
 * COLLABORATION TEAMS — the native port of
 * `apps/web/app/(app)/collaboration-teams/page.tsx`.
 *
 * GET /v1/collaboration-teams (the server resolves the active workspace from
 * the session) and GET /v1/collaboration-teams/entitlement. A workspace
 * without the collaboration capability answers 403 → an honest "not
 * available" state, never a fabricated list.
 *
 * The page is the counterpart of Members & Access: that surface decides WHO
 * can reach the workspace, this one how those members work together. Every
 * capacity figure and every create affordance is the SERVER's (the web
 * console records a user who "saw '1 of 2', got an enabled Create button, and
 * met a 409").
 *
 * Search and the archived filter go to the database; status, type and sort
 * apply to the page in hand, exactly as the web applies them.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { View, StyleSheet, Pressable } from "react-native";
import { useWorkspaceChangeCount } from "../../src/product/platform-context";
import { useRouter } from "expo-router";
import { apiFetch } from "../../src/api";
import { toSafeUserError, type SafeError } from "../../src/errors/safe-error";
import { formatUserDate } from "../../src/lib/date";
import { useToast } from "../../src/toast-context";
import {
  COLLABORATION_ENTITLEMENT_PATH,
  COLLABORATION_TEAMS_PATH,
  COLLABORATION_TEAM_TYPES,
  TEAMS_PLAN_LOCKED_COPY,
  collaborationUnavailableCopy,
  buildCreateTeamBody,
  createDisabledReason,
  formatTeamLimitReachedMessage,
  isValidTeamName,
  parseCollaborationEntitlement,
  parseCollaborationTeams,
  parseCollaborationRollup,
  parseCreatedTeamId,
  parseGrantedScope,
  teamTypeHint,
  type CollaborationRollupCard,
  type CollaborationEntitlement,
  parseCollaborationNextCursor,
  collaborationTeamSubtitle,
  collaborationRoleLabel,
  type CollaborationTeamRow,
  TEAMS_SCOPE_OPTIONS,
  TEAMS_SORT_OPTIONS,
  TEAMS_STATUS_OPTIONS,
  TEAM_TYPE_LABELS,
  buildCollaborationTeamsPath,
  parseCanGovernWorkspace,
  type TeamsScope,
  type TeamsSort,
  type TeamsStatusFilter,
} from "../../src/product/collaboration";
import { theme } from "../../src/theme/theme";
import { purchaseAvailability } from "../../src/product/billing-purchase";
import { upgradeActionLabel } from "../../src/product/billing";
import { useActiveSpaceBillingAuthority } from "../../src/product/use-active-space-billing";
import {
  ProovraShell,
  ProovraCard,
  ProovraButton,
  ProovraBadge,
  ProovraText,
  ProovraInput,
  ProovraFormField,
  ProovraFilterChips,
  ProovraFilterSearch,
  ProovraEmpty,
  ProovraErrorState,
  ProovraLoadingState,
  ProovraPageHeader,
  ProovraSheet,
  ProovraSupportReference,
} from "../../src/ui";

type Phase = "loading" | "ready" | "error" | "unavailable";

export default function CollaborationScreen() {
  const mobileCopy = useMobileCopy();
  const router = useRouter();
  const { addToast } = useToast();
  const [teams, setTeams] = useState<CollaborationTeamRow[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>("loading");
  const [error, setError] = useState<SafeError | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [entitlement, setEntitlement] = useState<CollaborationEntitlement | null>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDescription, setNewDescription] = useState("");
  // A failed create is said IN the form, with the support request id.
  const [createError, setCreateError] = useState<SafeError | null>(null);
  // Workspace-wide rollup; null on a participation-scoped response (band hidden).
  const [rollup, setRollup] = useState<CollaborationRollupCard[] | null>(null);
  const [newType, setNewType] = useState("GENERAL");
  const [scope, setScope] = useState<TeamsScope>("PARTICIPATING");
  const [grantedScope, setGrantedScope] = useState<TeamsScope>("PARTICIPATING");
  const [canGovern, setCanGovern] = useState(false);
  const governorDefaultApplied = useRef(false);
  // The web defaults to ALL: archived teams are rows too (page.tsx:153).
  const [statusFilter, setStatusFilter] = useState<TeamsStatusFilter>("ALL");
  const [typeFilter, setTypeFilter] = useState<string>("ALL");
  const [sortKey, setSortKey] = useState<TeamsSort>("ACTIVITY_DESC");
  const [searchText, setSearchText] = useState("");
  const [search, setSearch] = useState("");
  const [menuFor, setMenuFor] = useState<CollaborationTeamRow | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setSearch(searchText.trim()), 300);
    return () => clearTimeout(t);
  }, [searchText]);
  const [busy, setBusy] = useState(false);
  // These requests name no team and follow the server pointer.
  const workspaceChanges = useWorkspaceChangeCount();

  const load = useCallback(async (nextCursor: string | null, existing: CollaborationTeamRow[]) => {
    if (nextCursor) setLoadingMore(true);
    else setPhase("loading");
    setError(null);
    try {
      const data = await apiFetch(
        buildCollaborationTeamsPath({
          scope,
          includeArchived: statusFilter === "ARCHIVED" || statusFilter === "ALL",
          status: statusFilter,
          type: typeFilter,
          sort: sortKey,
          q: search,
          cursor: nextCursor,
        }),
      );
      const rows = parseCollaborationTeams(data);
      const governs = parseCanGovernWorkspace(data);
      setCanGovern(governs);
      // A governor defaults to the workspace they govern — once; choosing
      // "My teams" afterwards sticks (page.tsx:250-265).
      if (governs && !governorDefaultApplied.current) {
        governorDefaultApplied.current = true;
        if (scope !== "ALL") setScope("ALL");
      }
      setGrantedScope(parseGrantedScope(data));
      setTeams(nextCursor ? [...existing, ...rows] : rows);
      // Identical on every page, so "load more" keeps it.
      if (!nextCursor) setRollup(parseCollaborationRollup(data));
      setCursor(parseCollaborationNextCursor(data));
      setPhase("ready");
    } catch (err) {
      const safe = toSafeUserError(err, { message: "Couldn't load Teams. Try again." });
      // 403 = this workspace has no collaboration capability (Personal/plan).
      if (safe.kind === "forbidden") setPhase("unavailable");
      else {
        setError(safe);
        setPhase("error");
      }
    } finally {
      setLoadingMore(false);
    }
  }, [scope, statusFilter, typeFilter, sortKey, search]);

  useEffect(() => {
    void load(null, []);
  }, [load, workspaceChanges]);

  // Members audit CT-13 — the server filtered and ordered these; the rows are
  // shown as they arrive, never re-sorted as if one page were the list.
  const shown = teams;
  const controlsActive = search.length > 0 || statusFilter !== "ALL" || typeFilter !== "ALL";

  const loadEntitlement = useCallback(async () => {
    try {
      setEntitlement(parseCollaborationEntitlement(await apiFetch(COLLABORATION_ENTITLEMENT_PATH)));
    } catch {
      setEntitlement(null);
    }
  }, []);

  useEffect(() => {
    void loadEntitlement();
  }, [loadEntitlement, workspaceChanges]);

  const planLocked = entitlement?.planLocked === true;
  const disabledReason = entitlement ? createDisabledReason(entitlement) : null;
  const atCapacity = !!entitlement && !planLocked && !entitlement.canCreate;

  const closeCreate = () => {
    setCreating(false);
    setNewName("");
    setNewDescription("");
    setCreateError(null);
    setNewType("GENERAL");
  };

  const create = useCallback(async () => {
    if (!isValidTeamName(newName)) return;
    setBusy(true);
    setCreateError(null);
    try {
      const res = await apiFetch(COLLABORATION_TEAMS_PATH, {
        method: "POST",
        body: JSON.stringify(buildCreateTeamBody(newName, newType, newDescription)),
      });
      const id = parseCreatedTeamId(res);
      setNewName("");
      setNewDescription("");
      setNewType("GENERAL");
      setCreating(false);
      addToast("Team created.", "success");
      // The web opens the team it just made (page.tsx:649).
      if (id) router.push(`/collaboration-team/${id}` as never);
      await Promise.all([load(null, []), loadEntitlement()]);
    } catch (err) {
      const safe = toSafeUserError(err, { message: "We couldn't create the team. Please try again." });
      const e = err as { code?: string; details?: unknown };
      const limitCopy = e?.code === "TEAM_LIMIT_REACHED" ? formatTeamLimitReachedMessage(e.details) : null;
      setCreateError(limitCopy ? { ...safe, message: limitCopy } : safe);
    } finally {
      setBusy(false);
    }
  }, [newName, newType, newDescription, load, loadEntitlement, addToast, router]);

  const openTeam = (id: string, tab?: string) =>
    router.push((tab ? `/collaboration-team/${id}?tab=${tab}` : `/collaboration-team/${id}`) as never);

  // F-09 — the label names what this build can do at Billing: buy, or see plans.
  const upgradeLabel = upgradeActionLabel(purchaseAvailability());
  // B3A-F-004 (Free-user audit 0ea0) — Billing opens the VIEWER's own accounts.
  // In a workspace somebody else pays for, say who manages billing instead.
  const billingAuthority = useActiveSpaceBillingAuthority();
  const upgradeButton = billingAuthority.canManage === null ? null : billingAuthority.canManage === false ? (
    <ProovraText variant="label" color={theme.color.ink.secondary} testID="teams-billing-ask-owner">
      {billingAuthority.askCopy}
    </ProovraText>
  ) : (
    <ProovraButton
      label={upgradeLabel}
      accessibilityLabel={planLocked ? upgradeLabel : `${upgradeLabel} — ${disabledReason ?? "plan limit reached"}`}
      variant={planLocked ? "primary" : "secondary"}
      fullWidth={false}
      onPress={() => router.push("/billing" as never)}
    />
  );

  return (
    <ProovraShell>
      <ProovraPageHeader
        title={mobileCopy("Collaboration Teams")}
        subtitle={mobileCopy("Group workspace members to control case access and coordinate work.")}
        secondaryActions={
          <ProovraButton
            label={mobileCopy("Manage members & access")}
            variant="ghost"
            fullWidth={false}
            onPress={() => router.push("/(stack)/workspace-people" as never)}
          />
        }
        primaryAction={
          planLocked ? (
            // Plan-locked landing: no Create affordance known to be refused.
            upgradeButton
          ) : (
            <ProovraButton
              label={mobileCopy("Create team")}
              accessibilityLabel={disabledReason ? `Create Team — ${disabledReason}` : mobileCopy("Create Team")}
              fullWidth={false}
              disabled={entitlement === null || atCapacity}
              onPress={() => setCreating(true)}
            />
          )
        }
        contextStrip={
          entitlement && !planLocked && entitlement.teamsLimit !== null && entitlement.teamsUsed !== null && phase === "ready" ? (
            // The web PlanLimitBadge (components/billing/PlanLimitBadge.tsx) and its Upgrade at the limit.
            <View style={styles.inline} testID="teams-plan-limit">
              <ProovraText
                variant="label"
                weight="semibold"
                color={entitlement.teamsUsed >= entitlement.teamsLimit ? theme.color.status.risk.fg : theme.color.status.verified.fg}
              >
                {`${entitlement.plan ? `${entitlement.plan} plan · ` : ""}${entitlement.teamsUsed} of ${entitlement.teamsLimit} teams used`}
              </ProovraText>
              {entitlement.teamsUsed >= entitlement.teamsLimit && billingAuthority.canManage === true ? (
                <ProovraButton label={upgradeLabel === "Upgrade plan" ? mobileCopy("Upgrade") : upgradeLabel} variant="ghost" fullWidth={false} onPress={() => router.push("/billing" as never)} />
              ) : null}
              {atCapacity ? upgradeButton : null}
            </View>
          ) : undefined
        }
      />
      {atCapacity && disabledReason ? (
        <ProovraText variant="label" color={theme.color.status.pending.fg}>
          {disabledReason}
        </ProovraText>
      ) : null}

      {phase === "loading" ? (
        <ProovraLoadingState label={mobileCopy("Loading Teams")} />
      ) : phase === "unavailable" ? (
        <ProovraEmpty {...collaborationUnavailableCopy(entitlement)} />
      ) : phase === "error" && error ? (
        <ProovraCard testID="teams-error">
          <View style={styles.inline}>
            <ProovraText variant="h3" weight="semibold">
              {mobileCopy("Couldn't load Teams")}
            </ProovraText>
            <ProovraBadge label={mobileCopy("Error")} tone="risk" />
          </View>
          <ProovraErrorState message={error.message} requestId={error.requestId} onRetry={() => void load(null, [])} />
        </ProovraCard>
      ) : teams.length === 0 && planLocked ? (
        // THE ONLY STATE THAT MAY HIDE THE CONTROLS: a plan with zero Teams has nothing to filter.
        <ProovraEmpty
          title={TEAMS_PLAN_LOCKED_COPY}
          // AUDIT E-05 — a build that cannot buy says what Billing can show, not "Upgrade".
          purpose={`${entitlement?.plan ? `Your ${entitlement.plan} plan doesn't include Teams. ` : ""}Teams give you shared assignments, member invites, and collaborative review on cases and evidence. ${upgradeLabel === "Upgrade plan" ? "Upgrade to create one." : "See plans to compare which plans include them."}`}
        />
      ) : (
        <>
          {planLocked ? (
            <ProovraCard testID="teams-plan-restricted-notice">
              <View style={styles.inline}>
                <ProovraBadge label={mobileCopy("Plan-restricted — read-only membership")} tone="pending" />
              </View>
              <ProovraText variant="label" color={theme.color.ink.secondary}>
                {`${TEAMS_PLAN_LOCKED_COPY} Existing Teams and their data remain accessible.`}
              </ProovraText>
            </ProovraCard>
          ) : null}

          {rollup ? (
            <View style={styles.rollup} testID="teams-rollup">
              {rollup.map((c) => (
                <ProovraCard key={c.key} style={styles.rollupCard}>
                  <View accessible accessibilityLabel={`${c.label}: ${c.value}. ${c.meta}`} style={{ gap: 2 }}>
                    <ProovraText
                      variant="h3"
                      weight="bold"
                      color={theme.color.status[c.tone].fg}
                    >
                      {String(c.value)}
                    </ProovraText>
                    <ProovraText variant="label" weight="semibold">{c.label}</ProovraText>
                    <ProovraText variant="label" color={theme.color.ink.muted}>{c.meta}</ProovraText>
                  </View>
                </ProovraCard>
              ))}
            </View>
          ) : null}
          {grantedScope === "ALL" ? (
            <ProovraText variant="label" color={theme.color.ink.secondary} testID="teams-governance-notice">
              {mobileCopy("Showing every Team in this workspace. You can see them because you administer this workspace; you are not a member of the ones without a role below, and opening one does not join it.")}
            </ProovraText>
          ) : null}

          <ProovraFilterSearch value={searchText} onChange={setSearchText} placeholder={mobileCopy("Search teams…")} />
          {canGovern ? (
            <ProovraFilterChips label={mobileCopy("Which teams to show")} value={scope} onChange={(v) => setScope(v as TeamsScope)} options={TEAMS_SCOPE_OPTIONS} />
          ) : null}
          <ProovraFilterChips label={mobileCopy("Filter by status")} value={statusFilter} onChange={(v) => setStatusFilter(v as TeamsStatusFilter)} options={TEAMS_STATUS_OPTIONS} />
          <ProovraFilterChips
            label={mobileCopy("Filter by team type")}
            value={typeFilter}
            onChange={setTypeFilter}
            options={[{ value: "ALL", label: "All types" }, ...Object.entries(TEAM_TYPE_LABELS).map(([value, label]) => ({ value, label }))]}
          />
          <ProovraFilterChips label={mobileCopy("Sort teams")} value={sortKey} onChange={(v) => setSortKey(v as TeamsSort)} options={TEAMS_SORT_OPTIONS} />

          {shown.length === 0 ? (
            controlsActive ? (
              <ProovraEmpty
                presence="inline"
                title={mobileCopy("No teams match the current filters")}
                purpose="Archived teams are excluded unless the status filter includes them — an archived team still exists, and still holds its history."
                action={
                  <ProovraButton
                    label={mobileCopy("Show all teams")}
                    variant="secondary"
                    fullWidth={false}
                    onPress={() => {
                      setSearchText("");
                      setSearch("");
                      setStatusFilter("ALL");
                      setTypeFilter("ALL");
                    }}
                  />
                }
              />
            ) : (
              <ProovraEmpty
                title={mobileCopy("No teams yet")}
                purpose="A team is worth creating once more than one person is working the same cases: it gives that work one place to be assigned and discussed."
                action={
                  entitlement?.canCreate ? <ProovraButton label={mobileCopy("Create team")} fullWidth={false} onPress={() => setCreating(true)} /> : undefined
                }
              />
            )
          ) : (
            <View style={{ gap: theme.space.s2 }} testID="teams-list">
              {shown.map((team) => {
                const role = collaborationRoleLabel(team.viewerRole);
                const archived = team.status === "ARCHIVED";
                return (
                  <ProovraCard key={team.id} testID={`team-card-${team.id}`}>
                    <Pressable
                      onPress={() => openTeam(team.id)}
                      accessibilityRole="button"
                      accessibilityLabel={team.name}
                      style={{ gap: theme.space.s1 }}
                    >
                      <ProovraText variant="body" weight="semibold">
                        {team.name}
                      </ProovraText>
                      {team.description ? (
                        <ProovraText variant="bodySm" color={theme.color.ink.secondary} numberOfLines={2}>
                          {team.description}
                        </ProovraText>
                      ) : null}
                    </Pressable>
                    <View style={styles.inline}>
                      <ProovraBadge label={archived ? mobileCopy("Archived") : mobileCopy("Active")} tone={archived ? "pending" : "verified"} />
                      {team.teamType ? <ProovraBadge label={TEAM_TYPE_LABELS[team.teamType] ?? team.teamType} tone="neutral" /> : null}
                      {role ? <ProovraBadge tone="governance" label={role} /> : null}
                    </View>
                    <ProovraText variant="label" color={theme.color.ink.secondary}>
                      {collaborationTeamSubtitle(team)}
                    </ProovraText>
                    <View style={[styles.inline, { justifyContent: "space-between" }]}>
                      <ProovraText variant="label" color={theme.color.ink.muted}>
                        {team.lastActivityAt ? `Last activity ${formatUserDate(team.lastActivityAt)}` : mobileCopy("No activity yet")}
                      </ProovraText>
                      <View style={styles.inline}>
                        <ProovraButton label={mobileCopy("Open")} accessibilityLabel={`Open ${team.name}`} variant="secondary" fullWidth={false} onPress={() => openTeam(team.id)} />
                        <ProovraButton
                          label={mobileCopy("More")}
                          accessibilityLabel={`More actions for ${team.name}`}
                          variant="ghost"
                          fullWidth={false}
                          onPress={() => setMenuFor(team)}
                        />
                      </View>
                    </View>
                  </ProovraCard>
                );
              })}
            </View>
          )}
          {cursor ? (
            <View style={styles.more}>
              <ProovraButton label={mobileCopy("Load more")} variant="secondary" loading={loadingMore} onPress={() => void load(cursor, teams)} />
            </View>
          ) : null}
        </>
      )}

      {/* The web row's overflow menu (page.tsx:1084): Open team / Add people / Settings. */}
      <ProovraSheet visible={menuFor !== null} title={menuFor ? `Actions for ${menuFor.name}` : ""} onClose={() => setMenuFor(null)}>
        {menuFor ? (
          <View style={{ gap: theme.space.s2 }}>
            <ProovraButton label={mobileCopy("Open team")} variant="secondary" onPress={() => { const t = menuFor; setMenuFor(null); openTeam(t.id); }} />
            <ProovraButton label={mobileCopy("Add people")} variant="secondary" onPress={() => { const t = menuFor; setMenuFor(null); openTeam(t.id, "members"); }} />
            <ProovraButton label={mobileCopy("Settings")} variant="secondary" onPress={() => { const t = menuFor; setMenuFor(null); openTeam(t.id, "settings"); }} />
          </View>
        ) : null}
      </ProovraSheet>

      <ProovraSheet visible={creating} title={mobileCopy("Create a team")} onClose={closeCreate}>
        <ProovraText variant="bodySm" color={theme.color.ink.secondary}>
          {mobileCopy("A team groups people who already have access to this workspace, so you can assign work to them and keep the discussion together.")}
        </ProovraText>
        <ProovraFormField label="Name">
          <ProovraInput
            value={newName}
            onChangeText={(v) => setNewName(v.slice(0, 120))}
            placeholder={mobileCopy("e.g. Claim Investigations")}
            autoCapitalize="sentences"
            accessibilityLabel={mobileCopy("Team name")}
          />
        </ProovraFormField>
        <ProovraFormField label={mobileCopy("Description (optional)")}>
          <ProovraInput
            value={newDescription}
            onChangeText={(v) => setNewDescription(v.slice(0, 600))}
            placeholder={mobileCopy("What does this team work on?")}
            autoCapitalize="sentences"
            accessibilityLabel={mobileCopy("Description (optional)")}
            multiline
          />
        </ProovraFormField>
        <ProovraFilterChips
          label={mobileCopy("Template")}
          value={newType}
          onChange={setNewType}
          options={COLLABORATION_TEAM_TYPES.map((v) => ({ value: v, label: TEAM_TYPE_LABELS[v] ?? v }))}
        />
        <ProovraText variant="label" color={theme.color.ink.muted}>
          {`${teamTypeHint(newType)}. A label for what this team works on. It changes nothing about permissions or behaviour — it helps you find the team later.`}
        </ProovraText>
        {createError ? (
          <View style={{ gap: 2 }} testID="create-team-error">
            <ProovraText variant="bodySm" color={theme.color.status.risk.fg}>{createError.message}</ProovraText>
            <ProovraSupportReference reference={createError.requestId} />
          </View>
        ) : null}
        <View style={styles.inline}>
          <ProovraButton label={mobileCopy("Cancel")} variant="ghost" fullWidth={false} disabled={busy} onPress={closeCreate} />
          <ProovraButton
            label={busy ? mobileCopy("Creating…") : mobileCopy("Create team")}
            accessibilityLabel={mobileCopy("Submit new team")}
            fullWidth={false}
            loading={busy}
            disabled={!isValidTeamName(newName)}
            onPress={() => void create()}
          />
        </View>
      </ProovraSheet>
    </ProovraShell>
  );
}

const styles = StyleSheet.create({
  more: { marginTop: theme.space.s4 },
  inline: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: theme.space.s2 },
  rollup: { flexDirection: "row", flexWrap: "wrap", gap: theme.space.s2, marginVertical: theme.space.s2 },
  rollupCard: { flexBasis: "47%", flexGrow: 1 },
});
