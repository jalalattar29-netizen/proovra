import { useMobileCopy } from "../../src/mobile-copy";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { View, StyleSheet } from "react-native";
import { useRouter } from "expo-router";
import { apiFetch } from "../../src/api";
import { toSafeUserError } from "../../src/errors/safe-error";
import { formatUserDate, formatUserDateTime } from "../../src/lib/date";
import {
  resolveInboxUnread,
  resolveInboxRoute,
  inboxItemActionPath,
  type InboxItemAction,
} from "../../src/product/inbox";
import {
  DEFAULT_INBOX_SORT,
  INBOX_FILTER_LABELS,
  INBOX_SORT_OPTIONS,
  PRIMARY_VIEW_LABELS,
  READ_STATE_VIEWS,
  TONE_LABELS,
  TONE_STATUS,
  activeInboxFilterCount,
  buildInboxQueryPath,
  buildMarkAllReadBody,
  deriveInboxFilterContext,
  inboxItemMeta,
  inboxEmptyReason,
  INBOX_EMPTY_COPY,
  inboxResultNoun,
  inboxShowingText,
  inboxWorkspaceOptions,
  isInboxTone,
  parseInboxEnvelope,
  visibleInboxFilterGroups,
  type InboxCategoryFilter,
  type InboxEnvelope,
  type InboxSort,
  type InboxViewItem,
  type PrimaryView,
} from "../../src/product/inbox-view";
import { adoptSwitchedWorkspace, usePlatformContext } from "../../src/product/platform-context";
import { parseCanonicalMobileDeepLink, resolveMobileDeepLink } from "../../src/deep-link";
import { SWITCH_WORKSPACE_PATH, buildSwitchWorkspaceBody } from "../../src/product/spaces";
import { WORKSPACE_SWITCH_BLOCKED_BODY, workspaceSwitchBlocked } from "../../src/product/workspace-switch-guard";
import { useOptionalLocale } from "../../src/locale-context";

const isReadStateView = (v: string): v is "all" | "unread" | "read" => v === "all" || v === "unread" || v === "read";
import {
  notificationCategoryLabel,
  notificationItemText,
  notificationReadViewLabel,
  notificationSourceLabels,
} from "@proovra/shared";
import { theme } from "../../src/theme/theme";
import { useToast } from "../../src/toast-context";
import {
  ProovraShell,
  ProovraCard,
  ProovraButton,
  ProovraBadge,
  ProovraListRow,
  ProovraText,
  ProovraSheet,
  ProovraEmpty,
  ProovraFilterChips,
  ProovraPageHeader,
  ProovraCursorPager,
  ProovraLoadingState,
} from "../../src/ui";

type LoadState =
  | { kind: "loading" }
  | { kind: "ready"; data: InboxEnvelope }
  | { kind: "error"; status: number; message: string };

/**
 * NOTIFICATIONS — the native port of the canonical inbox page
 * (`apps/web/app/(app)/inbox/page.tsx`). Every axis — the primary view the
 * metric cards select, the category filter, the archive status, the workspace
 * and the sort — is sent to `GET /v1/me/inbox` and applied by the server to
 * the full population; the list pages by the server's cursor.
 */
export default function NotificationsScreen() {
  const mobileCopy = useMobileCopy();
  const router = useRouter();
  const { addToast } = useToast();
  const platform = usePlatformContext();

  const [state, setState] = useState<LoadState>({ kind: "loading" });
  /** The chrome draws from the last envelope while the next one loads (web lastEnvelope). */
  const [lastEnvelope, setLastEnvelope] = useState<InboxEnvelope | null>(null);
  const [items, setItems] = useState<InboxViewItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [pendingKey, setPendingKey] = useState<string | null>(null);

  const [primaryView, setPrimaryView] = useState<PrimaryView>("all");
  const [category, setCategory] = useState<InboxCategoryFilter>("all");
  const [archived, setArchived] = useState(false);
  const [workspaceId, setWorkspaceId] = useState("all");
  const [sort, setSort] = useState<InboxSort>(DEFAULT_INBOX_SORT);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);

  const locale = useOptionalLocale();
  const generation = useRef(0);
  const query = useMemo(
    () => ({ primaryView, category, archived, workspaceId, sort }),
    [primaryView, category, archived, workspaceId, sort],
  );

  const load = useCallback(async () => {
    const mine = (generation.current += 1);
    setState({ kind: "loading" });
    try {
      const data = parseInboxEnvelope(await apiFetch(buildInboxQueryPath(query)));
      // A newer load (a filter changed meanwhile) owns the screen.
      if (mine !== generation.current) return;
      setState({ kind: "ready", data });
      setLastEnvelope(data);
      setItems(data.items);
      setNextCursor(data.nextCursor);
    } catch (err) {
      if (mine !== generation.current) return;
      const status = typeof (err as { statusCode?: unknown })?.statusCode === "number" ? (err as { statusCode: number }).statusCode : 0;
      setState({ kind: "error", status, message: toSafeUserError(err, { message: "Could not load inbox." }).message });
    }
  }, [query]);

  useEffect(() => { void load(); }, [load]);

  const loadMore = useCallback(async () => {
    if (!nextCursor || loadingMore) return;
    const mine = generation.current;
    setLoadingMore(true);
    try {
      const data = parseInboxEnvelope(await apiFetch(buildInboxQueryPath({ ...query, cursor: nextCursor })));
      if (mine !== generation.current) return;
      setItems((prev) => [...prev, ...data.items]);
      setNextCursor(data.nextCursor);
      setState({ kind: "ready", data });
      setLastEnvelope(data);
    } catch (err) {
      // The button stays as the retry surface; what is on screen is kept.
      addToast(toSafeUserError(err, { message: "Could not load more." }).message, "error");
    } finally {
      setLoadingMore(false);
    }
  }, [nextCursor, loadingMore, query, addToast]);

  /**
   * The counts above the list reconcile from the SERVER after a per-item
   * action (same query, one row, envelope only) — the list and any loaded
   * pages stay put. A newer load supersedes it.
   */
  const refreshCounts = useCallback(async () => {
    const mine = generation.current;
    try {
      const data = parseInboxEnvelope(await apiFetch(buildInboxQueryPath({ ...query, pageSize: 1 })));
      if (mine !== generation.current) return;
      setState({ kind: "ready", data });
      setLastEnvelope(data);
    } catch {
      /* counts stay as they were; the next load reconciles them */
    }
  }, [query]);

  /** Per-item read / unread / archive / unarchive, optimistic then reconciled. */
  const act = useCallback(
    async (item: InboxViewItem, action: InboxItemAction) => {
      if (pendingKey) return;
      setPendingKey(item.itemKey);
      const before = items;
      setItems((prev) =>
        action === "archive"
          ? prev.filter((i) => i.itemKey !== item.itemKey)
          : prev.map((i) =>
              i.itemKey !== item.itemKey
                ? i
                : action === "unarchive"
                  ? { ...i, dismissedAt: null }
                  : { ...i, isRead: action === "read" },
            ),
      );
      try {
        await apiFetch(inboxItemActionPath(item.itemKey, action), { method: "POST" });
        // READ IS A STATE: the row stays in All and is found under Read. It
        // leaves only a view it no longer belongs to (Unread after a read,
        // Read after an unread).
        if ((action === "read" && primaryView === "unread") || (action === "unread" && primaryView === "read")) {
          setItems((prev) => prev.filter((i) => i.itemKey !== item.itemKey));
        }
        void refreshCounts();
      } catch (err) {
        setItems(before);
        addToast(toSafeUserError(err).message, "error");
      } finally {
        setPendingKey(null);
      }
    },
    [items, pendingKey, addToast, primaryView, refreshCounts],
  );

  /*
   * B2B-F-04 (Free-user audit 0ea0) — a RECORD destination goes through the
   * same server resolution as a universal link (POST /v1/deep-link/resolve):
   * the record's workspace is switched to first when it is not the active one,
   * and the item is marked read only once the destination actually opens. A
   * denial says so and leaves the item unread. Non-record destinations
   * (organizations, settings, intake links) open as before.
   */
  const activeTeamId = platform.context?.activeTeamId ?? null;
  /** Account-tier destinations are the same in every workspace. */
  const accountTierRoute = (r: string) => r === "/organizations" || r.startsWith("/organizations/") || r.startsWith("/settings");
  const open = useCallback(
    async (item: InboxViewItem, route: string) => {
      const markRead = () => {
        if (!item.isRead && item.canMarkRead) void act(item, "read");
      };
      const href = item.href ?? "";
      const url = href.startsWith("/") ? `https://app.proovra.com${href}` : "";
      // PRO-NC-04 / PRO-N1-02 — a workspace-owned destination opens IN the
      // item's workspace: switched to first (the header follows at once), and a
      // refused switch opens nothing and leaves the item unread.
      const switchToItemWorkspace = async (target: string | null | undefined): Promise<boolean> => {
        if (!target || target === activeTeamId || accountTierRoute(route)) return true;
        if (workspaceSwitchBlocked()) {
          addToast(WORKSPACE_SWITCH_BLOCKED_BODY, "error");
          return false;
        }
        try {
          const switched = await apiFetch(SWITCH_WORKSPACE_PATH, {
            method: "POST",
            body: JSON.stringify(buildSwitchWorkspaceBody(target)),
          });
          adoptSwitchedWorkspace(switched, target);
          return true;
        } catch {
          addToast("This item is not available.", "error");
          return false;
        }
      };
      if (!url || !parseCanonicalMobileDeepLink(url)) {
        if (!(await switchToItemWorkspace(item.workspaceId))) return;
        markRead();
        router.push(route as never);
        return;
      }
      const outcome = await resolveMobileDeepLink(url, {
        resolve: (input) =>
          apiFetch("/v1/deep-link/resolve", { method: "POST", body: JSON.stringify(input) }) as Promise<{
            ok?: boolean;
            workspaceId?: string;
          } | null>,
        hasActiveWork: workspaceSwitchBlocked,
      });
      if (outcome.status === "navigate") {
        // The server's answer decides; a family it cannot resolve yet (cases)
        // falls back to the item's own workspace.
        if (!(await switchToItemWorkspace(outcome.workspaceId ?? item.workspaceId))) return;
        markRead();
        router.push(outcome.route as never);
      } else if (outcome.status === "denied") {
        addToast("This item is not available.", "error");
      } else if (outcome.status === "offline") {
        addToast("You appear to be offline. Connect to the internet, then try again.", "error");
      } else if (outcome.status === "blocked_busy") {
        addToast(WORKSPACE_SWITCH_BLOCKED_BODY, "error");
      }
    },
    [act, router, activeTeamId, addToast],
  );

  /**
   * The web moved "Mark all as read" to its header bell, the surface where
   * clearing everything is what a person wants. Native has no bell panel, so
   * the capability stays reachable here — the same scoped POST.
   */
  const markAllRead = useCallback(async () => {
    setMarkingAll(true);
    try {
      // B2B-F-01 — scoped to what is on screen (workspace + category chip).
      await apiFetch("/v1/me/inbox/mark-all-read", {
        method: "POST",
        body: JSON.stringify(buildMarkAllReadBody({ category, workspaceId })),
      });
      await load();
    } catch (err) {
      addToast(toSafeUserError(err).message, "error");
    } finally {
      setMarkingAll(false);
    }
  }, [load, addToast, category, workspaceId]);

  const selectView = useCallback((v: PrimaryView) => setPrimaryView(v), []);
  /** Archived composes with the view — except Unread, which it cannot contain. */
  const toggleArchived = useCallback(() => {
    setArchived((was) => {
      if (!was) setPrimaryView((v) => (v === "unread" ? "all" : v));
      return !was;
    });
  }, []);
  const clearAllFilters = useCallback(() => {
    setCategory("all");
    setArchived(false);
    setWorkspaceId("all");
  }, []);

  const shell: InboxEnvelope | null = state.kind === "ready" ? state.data : lastEnvelope;
  const filterCtx = useMemo(() => deriveInboxFilterContext(platform.envelope), [platform.envelope]);
  const groups = visibleInboxFilterGroups(filterCtx, shell);
  const workspaceOptions = useMemo(() => inboxWorkspaceOptions(platform.envelope), [platform.envelope]);
  const activeCount = activeInboxFilterCount({ category, archived, workspaceId });
  const unread = shell ? resolveInboxUnread({ metricSummary: shell.metricSummary, scopeSummary: shell.scopeSummary }) ?? 0 : 0;

  const activeChips: Array<{ id: string; label: string; clear: () => void }> = [];
  if (archived) activeChips.push({ id: "archived", label: "Archived", clear: () => setArchived(false) });
  if (category !== "all") activeChips.push({ id: category, label: INBOX_FILTER_LABELS[category], clear: () => setCategory("all") });
  if (workspaceId !== "all") {
    activeChips.push({
      id: `workspace:${workspaceId}`,
      label: workspaceOptions.find((o) => o.value === workspaceId)?.label ?? "Workspace",
      clear: () => setWorkspaceId("all"),
    });
  }

  return (
    <ProovraShell>
      <ProovraPageHeader
        title={mobileCopy("Notifications")}
        subtitle={mobileCopy("Updates, assignments, mentions and integrity alerts relevant to you.")}
        primaryAction={
          <ProovraButton
            label={state.kind === "loading" ? mobileCopy("Refreshing…") : mobileCopy("Refresh")}
            accessibilityLabel={mobileCopy("Refresh")}
            variant="primary"
            fullWidth={false}
            disabled={state.kind === "loading"}
            onPress={() => void load()}
          />
        }
        secondaryActions={
          !archived && unread > 0 ? (
            <ProovraButton
              label={`Mark all read (${unread})`}
              variant="ghost"
              fullWidth={false}
              loading={markingAll}
              onPress={() => void markAllRead()}
            />
          ) : undefined
        }
      />

      {/* The preferences that decide what appears here, reached from the list itself. */}
      <ProovraListRow
        title={mobileCopy("Notification preferences")}
        subtitle={mobileCopy("Choose which notifications reach you, and how")}
        onPress={() => router.push("/(stack)/settings/notifications")}
      />

      {/* NO KPI WALL (2026-10-17) — the web's decision: an inbox, not a
          dashboard. The read-state chips below are the one control; Unread
          carries the server's unread total. Honesty about partial reads stays. */}
      {shell && !shell.mayAssertAllClear ? (
        <ProovraText variant="label" color={theme.color.status.pending.fg}>
          {locale === "de" ? `Einige Quellen konnten nicht gelesen werden. Die Liste ist möglicherweise unvollständig.${shell.incompleteSources.length ? " Betroffen: " + notificationSourceLabels(locale, shell.incompleteSources).join(", ") + "." : ""}` : `Some sources could not be read, so this may not be everything.${
            shell.incompleteSources.length > 0
              ? ` Affected: ${notificationSourceLabels(locale, shell.incompleteSources).join(", ")}.`
              : ""
          }`}
        </ProovraText>
      ) : null}

      {shell && archived && shell.historyAvailable === false ? (
        <ProovraCard>
          <ProovraText variant="bodySm" color={theme.color.ink.secondary}>
            {mobileCopy("Archived notifications are not available in this environment yet.")}
          </ProovraText>
        </ProovraCard>
      ) : null}

      {shell ? (
        <View accessibilityLabel={mobileCopy("Notification filters and sorting")} style={styles.block}>
          <ProovraFilterChips<PrimaryView>
            label={mobileCopy("Show")}
            value={primaryView}
            onChange={(v) => {
              if (v === "unread" && archived) return;
              selectView(v);
            }}
            options={READ_STATE_VIEWS.map((v) => ({ value: v, label: isReadStateView(v) ? notificationReadViewLabel(locale, v) : PRIMARY_VIEW_LABELS[v] }))}
          />
          <View style={styles.toolbarRow}>
            <ProovraButton
              label={activeCount > 0 ? `Filters (${activeCount})` : mobileCopy("Filters")}
              accessibilityLabel={mobileCopy("Filters")}
              variant="secondary"
              fullWidth={false}
              onPress={() => setFiltersOpen(true)}
            />
          </View>
          <ProovraFilterChips<InboxSort>
            label={mobileCopy("Sort")}
            value={sort}
            onChange={setSort}
            options={INBOX_SORT_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
          />
        </View>
      ) : null}

      {shell && activeChips.length > 0 ? (
        <View accessibilityLabel={mobileCopy("Active filters")} style={styles.chipRow}>
          {activeChips.map((chip) => (
            <ProovraButton
              key={chip.id}
              label={`${chip.label} ✕`}
              accessibilityLabel={`Remove ${chip.label} filter`}
              variant="secondary"
              fullWidth={false}
              onPress={chip.clear}
            />
          ))}
          <ProovraButton label={mobileCopy("Clear all")} variant="ghost" fullWidth={false} onPress={clearAllFilters} />
        </View>
      ) : null}

      {state.kind === "ready" ? (
        <View style={styles.block}>
          <ProovraText variant="bodySm" weight="semibold">
            {inboxShowingText(items.length, state.data, inboxResultNoun({ archived, primaryView, category }, items.length), locale, { archived, primaryView })}
          </ProovraText>
          {state.data.cappedSources.length > 0 ? (
            <ProovraText variant="label" color={theme.color.ink.muted}>
              {locale === "de" ? `Einige Quellen wurden begrenzt: ${notificationSourceLabels(locale, state.data.cappedSourceCodes).join(", ")}. Öffnen Sie für die vollständige Liste die jeweilige Konsole.` : `Some sources were capped: ${notificationSourceLabels(locale, state.data.cappedSourceCodes).join(", ")}. Open the relevant console for the full list.`}
            </ProovraText>
          ) : null}
        </View>
      ) : null}

      {state.kind === "loading" ? (
        <ProovraLoadingState label={mobileCopy("Loading inbox…")} />
      ) : state.kind === "error" ? (
        <ProovraCard>
          <View accessibilityRole="alert" style={styles.block}>
            <ProovraText variant="bodySm" weight="semibold" color={theme.color.status.risk.fg}>
              {mobileCopy("Couldn’t load inbox.")}
            </ProovraText>
            <ProovraText variant="label" color={theme.color.ink.secondary}>
              {`${state.status ? `HTTP ${state.status}: ` : ""}${state.message}`}
            </ProovraText>
            <ProovraButton label={mobileCopy("Retry")} variant="secondary" fullWidth={false} onPress={() => void load()} />
          </View>
        </ProovraCard>
      ) : items.length === 0 ? (
        // ONE EMPTY STATE, decided by what THIS view returned (shared rule).
        (() => {
          const reason = inboxEmptyReason({
            primaryView,
            archived,
            activeCount,
            mayAssertAllClear: shell?.mayAssertAllClear ?? true,
          });
          return (
            <ProovraEmpty
              framed
              title={INBOX_EMPTY_COPY[reason].title}
              purpose={INBOX_EMPTY_COPY[reason].body}
              action={
                reason === "filters" ? (
                  <ProovraButton label={mobileCopy("Clear filters")} variant="secondary" fullWidth={false} onPress={clearAllFilters} />
                ) : undefined
              }
            />
          );
        })()
      ) : (
        <View style={styles.list}>
          {items.map((item) => {
            const route = resolveInboxRoute(item.href);
            const busy = pendingKey === item.itemKey;
            const tone = isInboxTone(item.tone) ? item.tone : null;
            // Title and body in the reader's words; the server's English when the key is unknown.
            const text = notificationItemText(locale, { title: item.title, body: item.body ?? "", message: item.message });
            return (
              <ProovraCard key={item.itemKey} testID={`inbox-item-${item.itemKey}`}>
                <View style={styles.itemHead}>
                  {item.isRead === false ? <View style={styles.dot} accessibilityLabel={mobileCopy("Unread")} /> : null}
                  {tone ? <ProovraBadge label={TONE_LABELS[tone]} tone={TONE_STATUS[tone]} /> : null}
                  {item.category ? <ProovraBadge label={notificationCategoryLabel(locale, item.category)} tone="neutral" /> : null}
                </View>
                <ProovraText variant="bodySm" weight={item.isRead ? "medium" : "bold"}>
                  {text.title}
                </ProovraText>
                {text.body ? (
                  <ProovraText variant="label" color={theme.color.ink.secondary}>
                    {text.body}
                  </ProovraText>
                ) : null}
                <ProovraText variant="label" color={theme.color.ink.muted}>
                  {[formatUserDateTime(item.occurredAt), ...inboxItemMeta(item, formatUserDate)].join(" · ")}
                </ProovraText>
                <View style={styles.actions}>
                  {route ? (
                    <ProovraButton
                      label={mobileCopy("Open")}
                      accessibilityLabel={`Open: ${text.title}`}
                      variant="primary"
                      fullWidth={false}
                      onPress={() => void open(item, route)}
                    />
                  ) : null}
                  {item.canMarkRead ? (
                    <ProovraButton
                      label={item.isRead ? mobileCopy("Mark as unread") : mobileCopy("Mark as read")}
                      accessibilityLabel={`${item.isRead ? "Mark as unread" : "Mark as read"}: ${text.title}`}
                      variant="secondary"
                      fullWidth={false}
                      disabled={busy}
                      onPress={() => void act(item, item.isRead ? "unread" : "read")}
                    />
                  ) : null}
                  {/* History offers the way back out; anything the server lets you archive offers the way in. */}
                  {item.dismissedAt ? (
                    <ProovraButton
                      label={mobileCopy("Unarchive")}
                      accessibilityLabel={`Unarchive: ${text.title}`}
                      variant="secondary"
                      fullWidth={false}
                      disabled={busy}
                      onPress={() => void act(item, "unarchive")}
                    />
                  ) : item.canDismiss !== false ? (
                    <ProovraButton
                      label={mobileCopy("Archive")}
                      accessibilityLabel={`Archive: ${text.title}`}
                      variant="secondary"
                      fullWidth={false}
                      disabled={busy}
                      onPress={() => void act(item, "archive")}
                    />
                  ) : null}
                </View>
              </ProovraCard>
            );
          })}
          <ProovraCursorPager hasMore={!!nextCursor} loading={loadingMore} onLoadMore={() => void loadMore()} />
        </View>
      )}

      <ProovraSheet visible={filtersOpen} title={mobileCopy("Filters")} onClose={() => setFiltersOpen(false)}>
        <ProovraText variant="label" weight="semibold" color={theme.color.ink.secondary}>
          Status
        </ProovraText>
        <ProovraButton
          label={archived ? mobileCopy("Archived ✓") : mobileCopy("Archived")}
          accessibilityLabel={mobileCopy("Status: Archived")}
          variant={archived ? "primary" : "secondary"}
          fullWidth={false}
          onPress={toggleArchived}
        />
        {groups.map((g) => (
          <ProovraFilterChips<InboxCategoryFilter>
            key={g.id}
            label={g.label}
            value={category}
            // Single-choice; choosing the active one clears it (web selectAdvancedFilter).
            onChange={(k) => setCategory((cur) => (cur === k ? "all" : k))}
            options={g.keys.map((k) => ({ value: k, label: INBOX_FILTER_LABELS[k] }))}
          />
        ))}
        {workspaceOptions.length > 2 ? (
          <ProovraFilterChips
            label={mobileCopy("Workspace")}
            value={workspaceId}
            onChange={setWorkspaceId}
            options={workspaceOptions}
          />
        ) : null}
        <View style={styles.chipRow}>
          <ProovraButton
            label={mobileCopy("Clear filters")}
            variant="secondary"
            fullWidth={false}
            disabled={activeCount === 0}
            onPress={clearAllFilters}
          />
          <ProovraButton label={mobileCopy("Done")} variant="primary" fullWidth={false} onPress={() => setFiltersOpen(false)} />
        </View>
      </ProovraSheet>
    </ProovraShell>
  );
}

const styles = StyleSheet.create({
  block: { gap: theme.space.s2, marginBottom: theme.space.s3 },
  toolbarRow: { flexDirection: "row", gap: theme.space.s2 },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: theme.space.s2, marginBottom: theme.space.s3 },
  list: { gap: theme.space.s2 },
  itemHead: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: theme.space.s2, marginBottom: theme.space.s1 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: theme.space.s2, marginTop: theme.space.s2 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: theme.color.accent.a500 },
});
