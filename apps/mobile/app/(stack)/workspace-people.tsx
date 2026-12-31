import { useMobileCopy } from "../../src/mobile-copy";
/**
 * WORKSPACE PEOPLE — the native port of `apps/web/app/(app)/teams/[id]/page.tsx`
 * ("Members & Access").
 *
 * Members, invitations and seats for the ACTIVE workspace. The web keys this
 * surface by workspace id and reaches it through a resolver at `/people`
 * because no static href can name it; native has no URL bar at all, so it
 * takes the active workspace directly from the canonical platform context and
 * this screen IS the resolver's destination.
 *
 * Section order follows the web's two columns re-flowed into one: the header
 * and its four summary figures, the roster, pending invitations, recent
 * activity and the owner-only lifecycle region (the web's MAIN column), then
 * the rail — invite, workspace overview, the Collaboration Teams signpost,
 * external collaborators and the cases in this workspace.
 *
 * Counts come from the server's `stats`, never from the length of the member
 * page — the web route's own comment records what happened when a detail read
 * tried to carry every membership.
 *
 * Case links are NOT managed here (members audit MEM-05, IA decision
 * 2026-10-25): who can open a case is managed on the case itself.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import { useRouter } from "expo-router";

import { apiFetch } from "../../src/api";
import { formatUserDate, formatUserDateTime } from "../../src/lib/date";
import { toSafeUserError } from "../../src/errors/safe-error";
import { usePlatformContext } from "../../src/product/platform-context";
import { useToast } from "../../src/toast-context";
import { theme } from "../../src/theme/theme";
import {
  ProovraScreen,
  ProovraCard,
  ProovraText,
  ProovraButton,
  ProovraBadge,
  ProovraInput,
  ProovraFormField,
  ProovraListRow,
  ProovraPageHeader,
  ProovraPageSection,
  ProovraFilterSearch,
  ProovraFilterChips,
  ProovraLoadingState,
  ProovraEmpty,
  ProovraConfirmSheet,
  ProovraSheet,
  ProovraKpiGrid,
  ProovraDetailRows,
} from "../../src/ui";
import { RolePermissionsSheet } from "../../src/ui/role-permissions-sheet";
import { useAuth } from "../../src/auth-context";
import { MemberRemovalSheet } from "../../src/ui/member-removal";
import { ExternalCollaboratorsCard } from "../../src/ui/external-collaborators";
import { OwnershipOffers } from "../../src/ui/ownership-offers";
import { describeCollaborationTeamsKpi, describeWorkspaceLifecycle } from "@proovra/shared";
import { ChallengeStepUpSheet, useChallengeStepUp } from "../../src/ui/challenge-step-up";
import {
  INVITABLE_ROLES,
  MANAGEABLE_ROLES,
  RECENT_ACTIVITY_LIMIT,
  activityTone,
  buildRenameBody,
  buildRoleChangeBody,
  buildRoleChangeImpactPath,
  describeRoleChangeImpact,
  parseRoleChangeImpact,
  placementPrerequisiteApplies,
  PLACEMENT_PREREQUISITE_ACTION,
  PLACEMENT_PREREQUISITE_NOTE,
  type RoleChangeImpact,
  buildWorkspaceActivityPath,
  buildWorkspaceMemberPath,
  canChangeRole,
  canRemoveMember,
  canLeaveWorkspace,
  buildWorkspaceLeavePath,
  leaveFailureCopy,
  LEAVE_WORKSPACE_CONSEQUENCE,
  describeActivity,
  describeRoleChange,
  invitesReadFailure,
  memberStatusLabel,
  parseWorkspaceActivity,
  isWorkspaceOwner,
  resendErrorCopy,
  resendOutcome,
  seatsAvailable,
  validateWorkspaceName,
  type InvitesReadState,
  type WorkspaceActivity,
  buildWorkspaceInvitePath,
  buildWorkspaceInviteResendPath,
  buildWorkspaceInvitesPath,
  buildWorkspaceMembersPath,
  MEMBER_STATUS_FILTERS,
  rosterNoMatchCopy,
  type MemberStatusFilter,
  buildWorkspacePath,
  canInviteMore,
  inviteCreateOutcome,
  isExpiredInvite,
  looksLikeEmail,
  pendingInviteFigure,
  memberStatusTone,
  parseWorkspaceInvites,
  parseWorkspaceMembers,
  parseWorkspaceOverview,
  roleLabel,
  type WorkspaceInvite,
  type WorkspaceMember,
  type WorkspaceOverview,
} from "../../src/product/workspace-people";

type Phase = "loading" | "ready" | "failed";
type RosterState = "loading" | "ready" | "failed";

export default function WorkspacePeopleScreen() {
  const mobileCopy = useMobileCopy();
  const router = useRouter();
  const { addToast } = useToast();
  const { context, envelope, refresh: refreshContext } = usePlatformContext();
  // T-097 — outside Enterprise, a member needs a Collaboration Team before work.
  const placementApplies = placementPrerequisiteApplies(envelope);
  const teamId = context?.activeTeamId ?? null;
  const stepUp = useChallengeStepUp(teamId);

  const [phase, setPhase] = useState<Phase>("loading");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [overview, setOverview] = useState<WorkspaceOverview | null>(null);
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [roster, setRoster] = useState<RosterState>("loading");
  const [rosterError, setRosterError] = useState<string | null>(null);
  const [permissionsOpen, setPermissionsOpen] = useState(false);
  const { user: authUser } = useAuth();
  const selfId = authUser?.id ?? null;
  const [cursor, setCursor] = useState<string | null>(null);
  const [invites, setInvites] = useState<WorkspaceInvite[]>([]);
  // T-12 — roster status filter + search, sent to the server (the web's
  // WorkspaceMembersPanel). Changing either resets the cursor.
  const [memberStatus, setMemberStatus] = useState<MemberStatusFilter>("ALL");
  const [memberQuery, setMemberQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const rosterFilter = useMemo(() => ({ status: memberStatus, q: debouncedQuery }), [memberStatus, debouncedQuery]);
  const filtered = memberStatus !== "ALL" || debouncedQuery.trim().length > 0;
  const [invitesRead, setInvitesRead] = useState<InvitesReadState>("ready");

  const [inviteOpen, setInviteOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<string>("MEMBER");
  const [busy, setBusy] = useState(false);
  const [resendingId, setResendingId] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<WorkspaceInvite | null>(null);

  const [activity, setActivity] = useState<WorkspaceActivity[] | null>(null);
  const [roleFor, setRoleFor] = useState<WorkspaceMember | null>(null);
  // T-099 — a picked role is confirmed with what it does to held work first.
  const [roleConfirm, setRoleConfirm] = useState<{
    member: WorkspaceMember;
    role: string;
    impact: RoleChangeImpact | null;
    loading: boolean;
  } | null>(null);
  // T-14 — member removal (web MemberRemovalDialog) and the roster total.
  const [removing, setRemoving] = useState<WorkspaceMember | null>(null);
  // PRO-T1-02 — the caller ends their own membership (step-up, server checks).
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [memberTotal, setMemberTotal] = useState<number | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [draftName, setDraftName] = useState("");


  const applyRoster = useCallback((d: unknown) => {
    const mp = parseWorkspaceMembers(d);
    setMembers(mp.members);
    setMemberTotal(mp.total);
    setCursor(mp.nextCursor);
    setRoster("ready");
    setRosterError(null);
    return mp;
  }, []);

  const rosterFailure = useCallback((err: unknown) => {
    const code = (err as { statusCode?: number } | null)?.statusCode;
    setRoster("failed");
    setRosterError(
      code === 403 || code === 404
        ? "You no longer have access to this workspace's members. Reload the page or switch workspace."
        : toSafeUserError(err, { message: "The member list could not be loaded." }).message,
    );
  }, []);

  const reloadInvites = useCallback(async (): Promise<WorkspaceInvite[] | null> => {
    if (!teamId) return null;
    try {
      const list = parseWorkspaceInvites(await apiFetch(buildWorkspaceInvitesPath(teamId)));
      setInvites(list);
      setInvitesRead("ready");
      return list;
    } catch (err) {
      // A 403 is a statement about this user's role, not a failure of the page.
      setInvitesRead(invitesReadFailure(err));
      return null;
    }
  }, [teamId]);

  const load = useCallback(async () => {
    if (!teamId) return;
    setPhase("loading");
    setLoadError(null);
    let ov: WorkspaceOverview;
    try {
      ov = parseWorkspaceOverview(await apiFetch(buildWorkspacePath(teamId)));
    } catch (err) {
      setLoadError(toSafeUserError(err, { message: "Failed to load workspace" }).message);
      setPhase("failed");
      return;
    }
    setOverview(ov);
    setPhase("ready");

    // Every section below is independent: a refusal of one (a role gate, a
    // failure) must not take the page — or another section — with it.
    setRoster("loading");
    await Promise.all([
      apiFetch(buildWorkspaceMembersPath(teamId, null, rosterFilter)).then(applyRoster).catch(rosterFailure),
      reloadInvites(),
      apiFetch(buildWorkspaceActivityPath(teamId, 25))
        .then((d) => setActivity(parseWorkspaceActivity(d)))
        .catch(() => setActivity(null)),
    ]);
  }, [teamId, rosterFilter, applyRoster, rosterFailure, reloadInvites]);

  useEffect(() => {
    void load();
    // The roster filter re-reads only the roster (effect below), so the
    // whole-page load runs on workspace change alone.
  }, [teamId]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(memberQuery), 300);
    return () => clearTimeout(t);
  }, [memberQuery]);

  const reloadRoster = useCallback(async () => {
    if (!teamId) return null;
    try {
      return applyRoster(await apiFetch(buildWorkspaceMembersPath(teamId, null, rosterFilter)));
    } catch (err) {
      rosterFailure(err);
      return null;
    }
  }, [teamId, rosterFilter, applyRoster, rosterFailure]);

  // Re-read the ROSTER (not the whole page) when a filter changes.
  const firstFilter = useRef(true);
  useEffect(() => {
    if (firstFilter.current) {
      firstFilter.current = false;
      return;
    }
    if (!teamId) return;
    let live = true;
    apiFetch(buildWorkspaceMembersPath(teamId, null, rosterFilter))
      .then((d) => {
        if (live) applyRoster(d);
      })
      .catch((err) => addToast(toSafeUserError(err).message, "error"));
    return () => {
      live = false;
    };
  }, [teamId, rosterFilter, addToast, applyRoster]);

  const loadMore = useCallback(async () => {
    if (!teamId || !cursor) return;
    setBusy(true);
    try {
      const mp = parseWorkspaceMembers(await apiFetch(buildWorkspaceMembersPath(teamId, cursor, rosterFilter)));
      setMembers((prev) => [...prev, ...mp.members]);
      setCursor(mp.nextCursor);
    } catch (err) {
      addToast(toSafeUserError(err, { message: "More members could not be loaded. Try again." }).message, "error");
    } finally {
      setBusy(false);
    }
  }, [teamId, cursor, rosterFilter, addToast]);

  const invite = useCallback(async () => {
    if (!teamId) return;
    const value = email.trim();
    if (!looksLikeEmail(value)) {
      addToast("Enter an email address to invite.", "error");
      return;
    }
    setBusy(true);
    try {
      const created = await apiFetch(buildWorkspaceInvitesPath(teamId), {
        method: "POST",
        body: JSON.stringify({ email: value, role }),
      });
      setEmail("");
      setRole("MEMBER");
      setInviteOpen(false);
      // Second re-audit INV-03 / B8 — say what the server did: an invitation
      // whose email did not go out is not "sent" (the web's sentences).
      const outcome = inviteCreateOutcome(value, created);
      addToast(outcome.message, outcome.tone);
      await reloadInvites();
    } catch (err) {
      addToast(toSafeUserError(err, { message: "Failed to invite member" }).message, "error");
    } finally {
      setBusy(false);
    }
  }, [teamId, email, role, addToast, reloadInvites]);

  /**
   * POST …/invites/:inviteId/resend → { invite, emailSent }. It rotates the
   * token, so the link the person already holds stops working. The list is
   * REREAD before anything is announced, and the announcement says whether the
   * email actually went.
   */
  const resend = useCallback(
    async (target: WorkspaceInvite) => {
      if (!teamId || resendingId) return;
      setResendingId(target.id);
      let emailSent = false;
      try {
        const d = (await apiFetch(buildWorkspaceInviteResendPath(teamId, target.id), { method: "POST" })) as {
          emailSent?: unknown;
        } | null;
        emailSent = d?.emailSent === true;
      } catch (err) {
        const known = resendErrorCopy(err);
        addToast(known ?? toSafeUserError(err, { message: "The invitation could not be resent." }).message, "error");
        if (known) await reloadInvites();
        setResendingId(null);
        return;
      }
      const rows = await reloadInvites();
      setResendingId(null);
      const outcome = resendOutcome(target, emailSent, rows);
      addToast(outcome.message, outcome.tone);
    },
    [teamId, resendingId, addToast, reloadInvites],
  );

  const revoke = useCallback(async () => {
    if (!teamId || !revoking) return;
    const target = revoking;
    setBusy(true);
    try {
      await apiFetch(buildWorkspaceInvitePath(teamId, target.id), { method: "DELETE" });
      setRevoking(null);
      setInvites((prev) => prev.filter((i) => i.id !== target.id));
      addToast("Invite deleted", "success");
    } catch (err) {
      addToast(toSafeUserError(err, { message: "Failed to delete invite" }).message, "error");
    } finally {
      setBusy(false);
    }
  }, [teamId, revoking, addToast]);

  const changeRole = useCallback(
    async (member: WorkspaceMember, nextRole: string) => {
      if (!teamId || nextRole.toUpperCase() === member.role.toUpperCase()) {
        setRoleFor(null);
        return;
      }
      setRoleFor(null);
      setBusy(true);
      try {
        // A role change needs a fresh step-up (members audit ROLE-01).
        await stepUp.run((headers) =>
          apiFetch(buildWorkspaceMemberPath(teamId, member.id), {
            method: "PATCH",
            ...(headers ? { headers } : {}),
            body: JSON.stringify(buildRoleChangeBody(nextRole)),
          }),
        );
      } catch (err) {
        addToast(toSafeUserError(err, { message: "Failed to update role" }).message, "error");
        setBusy(false);
        return;
      }

      // An accepted request is not a completed change. The roster is reread
      // and the OUTCOME is reported from the reloaded row.
      const mp = await reloadRoster();
      const reread = mp?.members.find((m) => m.id === member.id) ?? null;
      const outcome = describeRoleChange(member, nextRole, mp ? reread : null);
      addToast(outcome.message, outcome.ok ? "success" : "error");
      setBusy(false);
    },
    [teamId, addToast, reloadRoster, stepUp],
  );

  /**
   * T-099 — before a role change, the server says what it would do to the
   * person's held work (GET …/role-change-impact). A failed or older-server
   * read is said in the confirmation, never treated as "nothing".
   */
  const pickRole = useCallback(
    async (member: WorkspaceMember, nextRole: string) => {
      setRoleFor(null);
      if (!teamId || nextRole.toUpperCase() === member.role.toUpperCase()) return;
      setRoleConfirm({ member, role: nextRole, impact: null, loading: true });
      let impact: RoleChangeImpact | null = null;
      try {
        impact = parseRoleChangeImpact(await apiFetch(buildRoleChangeImpactPath(teamId, member.id, nextRole)));
      } catch {
        impact = null;
      }
      setRoleConfirm((prev) =>
        prev && prev.member.id === member.id && prev.role === nextRole ? { ...prev, impact, loading: false } : prev,
      );
    },
    [teamId],
  );

  const leaveWorkspace = useCallback(async () => {
    if (!teamId) return;
    setLeaving(true);
    try {
      await stepUp.run((headers) =>
        apiFetch(buildWorkspaceLeavePath(teamId), {
          method: "POST",
          ...(headers ? { headers } : {}),
          body: JSON.stringify({}),
        }),
      );
      setLeaveOpen(false);
      addToast("You left this workspace.", "success");
      refreshContext();
      router.replace("/spaces" as never);
    } catch (err) {
      setLeaveOpen(false);
      addToast(leaveFailureCopy(err, toSafeUserError(err).message || null), "error");
    } finally {
      setLeaving(false);
    }
  }, [teamId, stepUp, addToast, refreshContext, router]);

  const rename = useCallback(async () => {
    if (!teamId) return;
    const invalid = validateWorkspaceName(draftName);
    if (invalid) {
      addToast(invalid, "error");
      return;
    }
    setBusy(true);
    try {
      const updated = (await apiFetch(buildWorkspacePath(teamId), {
        method: "PATCH",
        body: JSON.stringify(buildRenameBody(draftName)),
      })) as { name?: unknown } | null;
      const name = typeof updated?.name === "string" && updated.name ? updated.name : draftName.trim();
      setOverview((prev) => (prev ? { ...prev, name } : prev));
      setRenaming(false);
      addToast("Workspace name updated", "success");
    } catch (err) {
      addToast(toSafeUserError(err, { message: "Failed to update workspace name" }).message, "error");
    } finally {
      setBusy(false);
    }
  }, [teamId, draftName, addToast]);

  const seats = overview?.seats ?? null;
  const available = seats ? seatsAvailable(seats) : null;
  const roomLeft = seats ? canInviteMore(seats) : null;
  const canManage = overview?.canManageMembers === true;
  const currentRole =
    overview?.currentUserRole ?? members.find((m) => m.userId && m.userId === selfId)?.role ?? null;
  // Second re-audit B7 — the web's rule: EXPIRED invitations are listed but
  // not pending, and an unknown count is "—", never 0.
  const pendingCount = pendingInviteFigure({
    canManage: overview?.canManageMembers === true,
    invitesRead,
    invites,
    serverCount: overview?.pendingInviteCount,
  });
  // The server's counts — never the length of a page the screen happened to
  // load, and never 0 for a figure the server did not send (members
  // experience: unknown renders "—", as on the web).
  const openCaseCount = overview?.openCaseCount ?? null;
  const activeMemberCount = overview?.seats.activeMemberCount ?? null;
  const collaborationTeamsKpi = describeCollaborationTeamsKpi(overview?.collaborationTeams ?? null);
  // Member admission, not Teams: the Workspace member ceiling is 0 (FREE,
  // PAYG). An Enterprise contract may sell seats without Teams and still invites.
  const collaborationNotIncluded = overview?.seats.seatLimit === 0;

  const header = (subtitle: string | undefined, withActions: boolean) => (
    <ProovraPageHeader
      title={mobileCopy("Members & Access")}
      eyebrow={overview?.name ?? "Workspace"}
      subtitle={subtitle}
      secondaryActions={
        <>
          <ProovraButton label={mobileCopy("Back")} variant="ghost" fullWidth={false} onPress={() => router.back()} />
          {/* T-15 — the server's role → capability catalog (TeamPermissionMatrix). */}
          {withActions ? (
            <ProovraButton label={mobileCopy("Role permissions")} variant="secondary" fullWidth={false} onPress={() => setPermissionsOpen(true)} />
          ) : null}
        </>
      }
      primaryAction={
        withActions && canManage && !collaborationNotIncluded ? (
          <ProovraButton label={mobileCopy("Invite person")} fullWidth={false} onPress={() => setInviteOpen(true)} />
        ) : undefined
      }
    />
  );

  return (
    <ProovraScreen shell testID="workspace-people">
      {phase === "ready" && overview
        ? header(
            `Who can access ${overview.name ?? "this workspace"} — members, invitations, roles and access governance.${
              currentRole ? ` You are ${roleLabel(currentRole)}` : ""
            }${overview.effectivePlan ? ` · ${overview.effectivePlan} plan` : ""}`,
            true,
          )
        : header(teamId && phase === "loading" ? "Loading members, invitations and workspace cases…" : undefined, false)}
      <RolePermissionsSheet visible={permissionsOpen} currentRole={currentRole} onClose={() => setPermissionsOpen(false)} />

      {!teamId ? (
        <ProovraEmpty
          presence="page"
          title={mobileCopy("No workspace is selected")}
          purpose="People are managed inside a workspace. Switch to one, and this opens its members and invitations."
        />
      ) : null}

      {teamId && phase === "loading" ? <ProovraLoadingState label={mobileCopy("Loading members")} /> : null}
      {teamId && phase === "failed" ? (
        <ProovraEmpty
          presence="page"
          title={mobileCopy("Couldn't load this workspace")}
          purpose={loadError ?? "Workspace not found, or you no longer have access to it."}
          action={
            <View style={{ gap: theme.space.s2, alignItems: "center" }}>
              <ProovraButton label={mobileCopy("Try again")} fullWidth={false} onPress={() => void load()} />
              <ProovraButton label={mobileCopy("Back to workspaces")} variant="secondary" fullWidth={false} onPress={() => router.push("/spaces" as never)} />
            </View>
          }
        />
      ) : null}

      {phase === "ready" && overview ? (
        <>
          {/* SUMMARY — the four figures a person managing access needs; seats
              from the SERVER's projection, never counted from the rows. */}
          <ProovraKpiGrid
            items={[
              { key: "active", label: "Active members", value: activeMemberCount === null ? "—" : String(activeMemberCount), caption: "With access to this workspace", tone: "verified" },
              { key: "pending", label: "Pending invitations", value: pendingCount === null ? "—" : String(pendingCount), caption: "Sent, not yet accepted", tone: "pending" },
              {
                // Members experience B — active Collaboration Teams against the
                // gate's limit, worded by the same shared module as the web.
                key: "collaboration-teams",
                label: "Collaboration Teams",
                value: collaborationTeamsKpi.value,
                caption: collaborationTeamsKpi.meta,
                tone: collaborationTeamsKpi.tone === "warning" ? "pending" : collaborationTeamsKpi.tone,
              },
              {
                key: "cases",
                label: "Open cases",
                value: openCaseCount === null ? "—" : String(openCaseCount),
                caption: "Not resolved, closed or archived",
                tone: "governance",
                onPress: () => router.push("/cases" as never),
              },
            ]}
          />

          {/* A seat-full workspace says so once, here, rather than letting the
              operator discover it from a refusal. */}
          {seats && seats.seatLimit !== null && seats.seatLimit > 0 && available === 0 ? (
            <ProovraCard testID="people-seats-full">
              <ProovraText variant="bodySm" weight="semibold">
                {mobileCopy("Every seat is in use.")}
              </ProovraText>
              <ProovraText variant="label" color={theme.color.ink.secondary}>
                {mobileCopy("You can still send invitations, but an invited person can join only once a seat frees up or the contract adds seats.")}
              </ProovraText>
              <ProovraButton label={mobileCopy("Review plan and seats")} variant="ghost" fullWidth={false} onPress={() => router.push("/billing" as never)} />
            </ProovraCard>
          ) : null}

          {/* PRO-T1-06 - an ownership offer addressed to the viewer. */}
          <OwnershipOffers onAccepted={() => load()} />
          <ProovraPageSection title={mobileCopy("Members")}>
            <ProovraFilterSearch
              value={memberQuery}
              onChange={setMemberQuery}
              placeholder={canManage ? mobileCopy("Search by name or email") : mobileCopy("Search by name")}
            />
            <ProovraFilterChips
              label={mobileCopy("Filter members by status")}
              value={memberStatus}
              onChange={(v) => setMemberStatus(v as MemberStatusFilter)}
              options={MEMBER_STATUS_FILTERS}
            />
            {roster === "loading" ? (
              <ProovraText variant="label" color={theme.color.ink.muted}>
                {mobileCopy("Loading members…")}
              </ProovraText>
            ) : roster === "failed" ? (
              <ProovraEmpty
                presence="inline"
                title={rosterError ?? "The member list could not be loaded."}
                action={<ProovraButton label={mobileCopy("Try again")} variant="secondary" fullWidth={false} onPress={() => void reloadRoster()} />}
              />
            ) : members.length === 0 && filtered ? (
              <ProovraEmpty
                presence="inline"
                title={rosterNoMatchCopy(canManage).title}
                purpose={rosterNoMatchCopy(canManage).body}
              />
            ) : members.length === 0 ? (
              <ProovraEmpty
                presence="inline"
                title={mobileCopy("Nobody has access to this workspace yet")}
                purpose="Invite a colleague to give them access to this workspace's evidence, cases and reports."
                action={
                  canManage && !collaborationNotIncluded ? <ProovraButton label={mobileCopy("Invite person")} fullWidth={false} onPress={() => setInviteOpen(true)} /> : undefined
                }
              />
            ) : (
              <ProovraCard>
                {members.map((m) => {
                  const isSelf = !!m.userId && m.userId === selfId;
                  // Only where the server would accept the change: OWNER moves
                  // by transfer, and nobody edits their own role.
                  const editable = canChangeRole(m, canManage) && !isSelf;
                  return (
                    <ProovraListRow
                      key={m.id}
                      title={`${m.displayName}${isSelf ? " (you)" : ""}`}
                      subtitle={
                        [m.email, m.joinedAtIso ? `Joined ${formatUserDate(m.joinedAtIso)}` : null].filter(Boolean).join(" · ") ||
                        undefined
                      }
                      // Opening the role picker IS the row action; a row that
                      // cannot be managed stays inert.
                      onPress={editable ? () => setRoleFor(m) : undefined}
                      accessibilityHint={editable ? "Change this person's workspace role" : undefined}
                      trailing={
                        <View style={{ flexDirection: "row", gap: theme.space.s1, alignItems: "center", flexWrap: "wrap", justifyContent: "flex-end" }}>
                          <ProovraBadge label={roleLabel(m.role)} tone={m.role.toUpperCase() === "OWNER" ? "governance" : "neutral"} />
                          <ProovraBadge label={memberStatusLabel(m.status)} tone={memberStatusTone(m.status)} />
                          {canLeaveWorkspace(m, selfId) ? (
                            <ProovraButton
                              label={mobileCopy("Leave workspace")}
                              accessibilityLabel={mobileCopy("Leave this workspace")}
                              variant="ghost"
                              fullWidth={false}
                              testID="workspace-leave"
                              onPress={() => setLeaveOpen(true)}
                            />
                          ) : null}
                          {canRemoveMember(m, canManage, selfId) ? (
                            <ProovraButton
                              label={mobileCopy("Remove")}
                              accessibilityLabel={`Remove ${m.displayName}`}
                              variant="ghost"
                              fullWidth={false}
                              onPress={() => setRemoving(m)}
                            />
                          ) : null}
                        </View>
                      }
                    />
                  );
                })}
              </ProovraCard>
            )}
            {roster === "ready" && members.length > 0 && memberTotal !== null ? (
              <ProovraText variant="label" color={theme.color.ink.muted}>
                {`Showing ${members.length} of ${memberTotal} ${filtered ? "matching " : ""}${memberTotal === 1 ? "person" : "people"}`}
              </ProovraText>
            ) : null}
            {roster === "ready" && cursor ? (
              <ProovraButton label={mobileCopy("Load more")} variant="secondary" loading={busy} onPress={() => void loadMore()} />
            ) : null}
          </ProovraPageSection>

          {/* PENDING INVITATIONS — rendered when there are any, or when the
              viewer can create one. Zero is a sentence, not a slab. */}
          {invites.length > 0 || canManage ? (
            <ProovraPageSection title={mobileCopy("Pending invitations")}>
              {canManage && invitesRead !== "ready" ? (
                <ProovraEmpty
                  presence="inline"
                  title={
                    invitesRead === "refused"
                      ? mobileCopy("Your role cannot list this workspace's invitations.")
                      : mobileCopy("Pending invitations could not be loaded.")
                  }
                  action={<ProovraButton label={mobileCopy("Try again")} variant="secondary" fullWidth={false} onPress={() => void reloadInvites()} />}
                />
              ) : invites.length === 0 ? (
                <ProovraText variant="bodySm" color={theme.color.ink.secondary}>
                  {mobileCopy("No invitations outstanding — everyone invited has either joined or had their invitation withdrawn. New invitations are delivered by email.")}
                </ProovraText>
              ) : (
                <ProovraCard>
                  {invites.map((i) => (
                    <View key={i.id} style={{ gap: theme.space.s1, paddingVertical: theme.space.s2 }}>
                      <View style={{ flexDirection: "row", gap: theme.space.s2, alignItems: "center", flexWrap: "wrap" }}>
                        <ProovraText variant="body" weight="semibold">
                          {i.email}
                        </ProovraText>
                        <ProovraBadge label={roleLabel(i.role)} tone="neutral" />
                      </View>
                      <ProovraText variant="label" color={theme.color.ink.muted}>
                        {[
                          i.lastResentAtIso
                            ? `Resent ${formatUserDate(i.lastResentAtIso)}`
                            : i.createdAtIso
                              ? `Sent ${formatUserDate(i.createdAtIso)}`
                              : null,
                          // Second re-audit B7 — the web's row: an expired, still-open
                          // invitation is labelled, and Resend renews it.
                          isExpiredInvite(i)
                            ? `Expired${i.expiresAtIso ? ` ${formatUserDate(i.expiresAtIso)}` : ""} — resend to renew`
                            : i.expiresAtIso
                              ? `Expires ${formatUserDate(i.expiresAtIso)}`
                              : null,
                        ]
                          .filter(Boolean)
                          .join(" · ") || "—"}
                      </ProovraText>
                      {canManage ? (
                        <View style={{ gap: theme.space.s1 }}>
                          <View style={{ flexDirection: "row", gap: theme.space.s2 }}>
                            <ProovraButton
                              label={mobileCopy("Resend")}
                              accessibilityLabel={`Resend invitation to ${i.email}`}
                              variant="secondary"
                              fullWidth={false}
                              loading={resendingId === i.id}
                              disabled={resendingId !== null}
                              onPress={() => void resend(i)}
                            />
                            <ProovraButton
                              label={mobileCopy("Revoke")}
                              accessibilityLabel={`Revoke invitation to ${i.email}`}
                              variant="ghost"
                              fullWidth={false}
                              disabled={resendingId === i.id}
                              onPress={() => setRevoking(i)}
                            />
                          </View>
                          <ProovraText variant="label" color={theme.color.ink.muted}>
                            {mobileCopy("Resend sends a new link by email. The link sent earlier stops working.")}
                          </ProovraText>
                        </View>
                      ) : null}
                    </View>
                  ))}
                </ProovraCard>
              )}
            </ProovraPageSection>
          ) : null}

          {/* RECENT ACTIVITY — a marker, a sentence, a time; only when there is any. */}
          {activity && activity.length > 0 ? (
            <ProovraPageSection title={mobileCopy("Recent activity")}>
              <ProovraCard>
                {activity.slice(0, RECENT_ACTIVITY_LIMIT).map((a) => (
                  <View key={a.id} style={{ flexDirection: "row", gap: theme.space.s2, paddingVertical: theme.space.s2 }}>
                    <View
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: 4,
                        marginTop: 6,
                        backgroundColor: theme.color.status[activityTone(a.eventType)].solid,
                      }}
                    />
                    <View style={{ flex: 1, gap: 2 }}>
                      <ProovraText variant="bodySm">{describeActivity(a)}</ProovraText>
                      {a.occurredAtIso ? (
                        <ProovraText variant="label" color={theme.color.ink.muted}>
                          {formatUserDateTime(a.occurredAtIso)}
                        </ProovraText>
                      ) : null}
                    </View>
                  </View>
                ))}
              </ProovraCard>
            </ProovraPageSection>
          ) : null}

          {/* WORKSPACE LIFECYCLE IS NOT A PEOPLE CONTROL (members audit LIFE-01/02).
              Transfer and closure live on Settings → Workspace lifecycle,
              rendered from the server's lifecycle projection; no Workspace
              kind has a delete control anywhere. */}
          {isWorkspaceOwner(overview) && overview?.lifecycle ? (
            <ProovraCard testID="people-lifecycle-pointer">
              <ProovraText variant="h3" weight="semibold">
                {mobileCopy("Workspace lifecycle")}
              </ProovraText>
              <ProovraText variant="bodySm" color={theme.color.ink.secondary}>
                {describeWorkspaceLifecycle(overview.lifecycle).explanation}
              </ProovraText>
              {/* Members experience D — straight to where the lifecycle is
                  controlled: a Personal Workspace closes with its account
                  (Settings → Privacy & data); an owned Workspace has real
                  closure and transfer controls; an Organization Workspace
                  ends through offboarding and offers nothing here. */}
              {overview.lifecycle.kind === "PERSONAL" ? (
                <ProovraButton
                  label={mobileCopy("Close account")}
                  variant="secondary"
                  fullWidth={false}
                  onPress={() => router.push("/settings/privacy" as never)}
                />
              ) : overview.lifecycle.kind === "OWNED" ? (
                <ProovraButton
                  label={mobileCopy("Manage workspace lifecycle")}
                  variant="secondary"
                  fullWidth={false}
                  onPress={() => router.push("/settings/workspace-lifecycle" as never)}
                />
              ) : null}
            </ProovraCard>
          ) : null}

          {/* ---- THE RAIL ---- */}

          {/* A plan that admits nobody but the owner offers no invitation (402). */}
          {canManage && !collaborationNotIncluded ? (
            <ProovraCard testID="people-rail-invite">
              <ProovraText variant="h3" weight="semibold">
                {mobileCopy("Invite people")}
              </ProovraText>
              <ProovraText variant="bodySm" color={theme.color.ink.secondary}>
                {mobileCopy("Send someone an invitation to join this workspace. They are delivered by email, and the recipient joins by following the link in that message.")}
              </ProovraText>
              <ProovraButton label={mobileCopy("Invite person")} onPress={() => setInviteOpen(true)} />
            </ProovraCard>
          ) : null}

          <ProovraPageSection
            title={mobileCopy("Workspace overview")}
            actions={
              canManage ? (
                <ProovraButton
                  label={mobileCopy("Rename")}
                  accessibilityLabel={mobileCopy("Rename workspace")}
                  variant="secondary"
                  fullWidth={false}
                  onPress={() => {
                    setDraftName(overview.name ?? "");
                    setRenaming(true);
                  }}
                />
              ) : undefined
            }
          >
            <ProovraCard testID="people-workspace-overview">
              <ProovraDetailRows
                rows={[
                  { label: "Name", value: overview.name ?? "—" },
                  // The row STAYS when the plan is unknown, and says so.
                  { label: "Plan", value: overview.effectivePlan ?? "—" },
                  ...(overview.ownerLabel ? [{ label: "Owner", value: overview.ownerLabel }] : []),
                  {
                    label: "Members",
                    value:
                      seats?.seatLimit === null || !seats
                        ? `${activeMemberCount} active`
                        : `${seats.seatUsed ?? activeMemberCount} of ${seats.seatLimit} seats used`,
                  },
                ]}
              />
              {/* The web People rail's Billing entry (teams/[id]/page.tsx:1978). */}
              <ProovraButton label={mobileCopy("Open billing")} variant="secondary" fullWidth={false} onPress={() => router.push("/billing" as never)} />
              <ProovraText variant="label" color={theme.color.ink.muted}>
                {mobileCopy("Storage, subscription and payment for this workspace are managed in Billing.")}
              </ProovraText>
            </ProovraCard>
          </ProovraPageSection>

          {/* THE BRIDGE — a signpost to the operational groups, not documentation. */}
          <ProovraCard testID="people-collaboration-bridge">
            <ProovraText variant="h3" weight="semibold">
              {mobileCopy("Collaboration Teams")}
            </ProovraText>
            <ProovraText variant="bodySm" color={theme.color.ink.secondary}>
              {mobileCopy("Group workspace members to control case access and coordinate work.")}
            </ProovraText>
            <ProovraButton label={mobileCopy("Organise members")} variant="secondary" onPress={() => router.push("/(tabs)/teams" as never)} />
          </ProovraCard>

          {/* T-14 — external collaborators and per-case revoke (web TeamAccessReviewCard). */}
          {teamId ? (
            <ProovraPageSection title={mobileCopy("External collaborators")}>
              <ExternalCollaboratorsCard teamId={teamId} />
            </ProovraPageSection>
          ) : null}

          {/*
            Case link management was removed from Members & Access (members
            audit MEM-05, IA decision 2026-10-25), on web and here alike: it
            offered one page of cases and is not people management. Who can
            open a case is managed on the case itself.
          */}
        </>
      ) : null}

      {/* INVITE — the canonical workspace invitation. Email only: that is the
          only channel the invitation service delivers through. */}
      <ProovraSheet visible={inviteOpen} title={mobileCopy("Invite a person to this workspace")} onClose={() => setInviteOpen(false)}>
        <ProovraText variant="bodySm" color={theme.color.ink.secondary}>
          {mobileCopy("They receive an email with a secure link. A pending invitation does not use a seat — the seat is claimed when they accept.")}
        </ProovraText>
        {roomLeft === false ? (
          <ProovraText variant="label" color={theme.color.status.pending.fg}>
            {mobileCopy("Every seat is in use. The invitation is still sent; the person can join once a seat frees up.")}
          </ProovraText>
        ) : null}
        <ProovraFormField label={mobileCopy("Email address")}>
          <ProovraInput
            value={email}
            onChangeText={setEmail}
            placeholder="colleague@example.com"
            autoCapitalize="none"
            keyboardType="email-address"
            accessibilityLabel={mobileCopy("Email address to invite")}
          />
        </ProovraFormField>
        <ProovraFilterChips
          label={mobileCopy("Workspace role")}
          value={role}
          onChange={setRole}
          options={INVITABLE_ROLES.map((r) => ({ value: r, label: roleLabel(r) }))}
        />
        <ProovraText variant="label" color={theme.color.ink.muted}>
          {mobileCopy("Access across this whole workspace. Roles inside a Collaboration Team are separate. Ownership is not granted by invitation — it moves by transfer.")}
        </ProovraText>
        {placementApplies ? (
          <View style={{ gap: theme.space.s1 }} testID="invite-placement-note">
            <ProovraText variant="label" color={theme.color.ink.secondary}>
              {PLACEMENT_PREREQUISITE_NOTE}
            </ProovraText>
            <ProovraButton
              label={PLACEMENT_PREREQUISITE_ACTION}
              variant="ghost"
              fullWidth={false}
              onPress={() => {
                setInviteOpen(false);
                router.push("/(tabs)/teams" as never);
              }}
            />
          </View>
        ) : null}
        <View style={{ flexDirection: "row", gap: theme.space.s2, flexWrap: "wrap" }}>
          <ProovraButton label={mobileCopy("Cancel")} variant="ghost" fullWidth={false} onPress={() => setInviteOpen(false)} />
          <ProovraButton
            label={busy ? mobileCopy("Sending…") : mobileCopy("Send invitation")}
            fullWidth={false}
            loading={busy}
            disabled={!email.trim()}
            onPress={() => void invite()}
          />
        </View>
      </ProovraSheet>

      {teamId ? (
        <MemberRemovalSheet
          teamId={teamId}
          member={removing}
          onClose={() => setRemoving(null)}
          onRemoved={async (gone) => {
            setRemoving(null);
            // The outcome is reported from the RE-READ roster, as the web does.
            const mp = await reloadRoster();
            if (!mp) {
              addToast("The member was removed, but the list could not be reloaded to confirm it. Reload the page.", "error");
              return;
            }
            const still = mp.members.some((x) => x.id === gone.id || (x.userId && x.userId === gone.userId));
            addToast(
              still ? "The removal was accepted, but the reloaded list still shows this person. Reload the page before trying again." : "Member removed",
              still ? "error" : "success",
            );
            if (!still) {
              // The figures are the server's; re-read them rather than guess.
              void load();
            }
          }}
        />
      ) : null}

      <ProovraSheet
        visible={roleFor !== null}
        title={roleFor ? `Workspace role for ${roleFor.displayName}` : ""}
        onClose={() => setRoleFor(null)}
      >
        {/* OWNER is not offered: ownership moves by transfer, not by role. */}
        {MANAGEABLE_ROLES.map((r) => (
          <ProovraListRow
            key={r}
            title={roleLabel(r)}
            subtitle={roleFor && r.toUpperCase() === roleFor.role.toUpperCase() ? mobileCopy("Their current role") : undefined}
            onPress={() => {
              if (roleFor) void pickRole(roleFor, r);
            }}
          />
        ))}
      </ProovraSheet>

      <ProovraConfirmSheet
        visible={roleConfirm !== null}
        title={roleConfirm ? `Change ${roleConfirm.member.displayName}'s role?` : ""}
        consequence={
          roleConfirm
            ? roleConfirm.loading
              ? "Checking what this changes for the work they hold…"
              : describeRoleChangeImpact(roleConfirm.member.displayName, roleConfirm.role, roleConfirm.impact)
            : ""
        }
        confirmLabel={roleConfirm ? `Make ${roleLabel(roleConfirm.role.toUpperCase())}` : "Change role"}
        busy={busy || roleConfirm?.loading === true}
        onConfirm={() => {
          const pending = roleConfirm;
          setRoleConfirm(null);
          if (pending) void changeRole(pending.member, pending.role);
        }}
        onCancel={() => setRoleConfirm(null)}
      />

      <ProovraSheet visible={renaming} title={mobileCopy("Rename this workspace")} onClose={() => setRenaming(false)}>
        <ProovraFormField label={mobileCopy("Workspace name")}>
          <ProovraInput value={draftName} onChangeText={setDraftName} autoCapitalize="sentences" accessibilityLabel={mobileCopy("Workspace name")} />
        </ProovraFormField>
        <View style={{ flexDirection: "row", gap: theme.space.s2 }}>
          <ProovraButton label={mobileCopy("Cancel")} variant="ghost" fullWidth={false} onPress={() => setRenaming(false)} />
          <ProovraButton
            label={busy ? mobileCopy("Saving…") : mobileCopy("Save name")}
            fullWidth={false}
            loading={busy}
            disabled={validateWorkspaceName(draftName) !== null}
            onPress={() => void rename()}
          />
        </View>
      </ProovraSheet>

      <ProovraConfirmSheet
        visible={revoking !== null}
        title={mobileCopy("Revoke this invitation?")}
        consequence={
          revoking
            ? `${revoking.email} will no longer be able to accept the invitation link. The recipient is not notified. To invite them again, send a fresh invitation.`
            : ""
        }
        confirmLabel="Revoke invitation"
        tone="danger"
        busy={busy}
        onConfirm={() => void revoke()}
        onCancel={() => setRevoking(null)}
      />

      <ProovraConfirmSheet
        visible={leaveOpen}
        title={mobileCopy("Leave this workspace?")}
        consequence={LEAVE_WORKSPACE_CONSEQUENCE}
        confirmLabel="Leave workspace"
        tone="danger"
        busy={leaving}
        onConfirm={() => void leaveWorkspace()}
        onCancel={() => setLeaveOpen(false)}
      />

      <ChallengeStepUpSheet stepUp={stepUp} />
    </ProovraScreen>
  );
}
