"use client";
import { filterOptionLabel } from "../../lib/filter-option-copy";
import { useCasesCopy as useExpansionCopy } from "../../lib/cases-copy/use-cases-copy";

/**
 * Matter workspace — Access tab. Who can open this case, and the one place a
 * case manager changes that.
 *
 *   GET    /v1/cases/:id                    the case's individual grants (`case.access`)
 *   GET    /v1/cases/:id/team-members       active workspace members (managers only)
 *   POST   /v1/cases/:id/access             give one active workspace member access
 *   DELETE /v1/cases/:id/access/:accessId   remove an individual grant
 *
 * `POST /access` is the canonical grant: `share-team` is the same grant under
 * an older name, and `share-email` exists for address-based callers.
 *
 * WHO MAY CHANGE ACCESS is the server's MANAGE_ACCESS decision
 * (`evaluateCaseMutationPermission`), projected on the matter envelope as
 * `viewer.canManageAccess` with its reason in `viewer.disabledReasons.manageAccess`.
 * A viewer who may not change access sees the list, a disabled grant control
 * carrying the server's reason, and no remove buttons.
 *
 * THE ACCESS MODEL, stated truthfully on the page: while a case has no
 * individual grants, every active member of its workspace can open it. The
 * first grant RESTRICTS it to the case owner plus the people listed, so that
 * first grant is confirmed and says so; removing the last grant opens it to
 * the workspace again, and that removal says so too.
 *
 * Every change is confirmed by rereading the grants before success is
 * announced. Errors are shown only through toSafeUserError.
 */

import { AppListbox } from "../app-primitives/AppListbox";
import { useCallback, useEffect, useRef, useState } from "react";
import { identifierLabel } from "@proovra/shared";

import { apiFetch } from "../../lib/api";
import { formatUserDate } from "../../lib/date";
import { toSafeUserError } from "../../lib/feedback/toSafeUserError";
import { useConfirmAction } from "../ui/ConfirmActionModal";
import { RESTRICTED_CASE_OWNER_VISIBILITY } from "../../lib/members/membership-disclosures";
import { ReasonedActionButton } from "../../app/(app)/evidence/[id]/components/ReasonedActionButton";
import {
  WorkspaceMemberSelect,
  type WorkspaceMember,
} from "../../app/(app)/evidence/[id]/components/WorkspaceMemberSelect";

type Grant = {
  id: string;
  userId: string;
  createdAt: string;
  user?: { id: string; email: string | null; displayName: string | null } | null;
};

/** A Collaboration Team granted this case (members audit ACC-01). */
type TeamGrant = {
  id: string;
  createdAt: string;
  collaborationTeam: { id: string; name: string; status: string };
};

type CaseDetailResponse = {
  case: {
    id: string;
    ownerUserId: string | null;
    access?: Grant[];
    teamAccess?: TeamGrant[];
    /**
     * Whether the case is restricted, decided by the server's one rule
     * (members re-audit, second round, defect 2): a case whose list emptied
     * after a departure is still restricted by its flag.
     */
    restricted?: boolean;
    restrictedAtUtc?: string | null;
  };
};

type TeamCandidate = { id: string; name: string };

type TeamMemberRow = {
  userId: string;
  email: string | null;
  displayName: string | null;
  role?: string;
};

type Load<T> =
  | { status: "loading" }
  | { status: "ready"; data: T }
  | { status: "failed"; message: string };

export type MatterAccessViewer = {
  userId: string;
  canManageAccess?: boolean;
  /**
   * PRO-K1-13 — a new grant is offered (plan-gated server-side; revocation
   * stays open). Absent on an older API: the grant follows canManageAccess.
   */
  canGrantAccess?: boolean;
  disabledReasons?: Readonly<Record<string, string>>;
};

/**
 * PRO-K1-13 — what restricting actually does, said before it is done: the
 * linked records close to everyone off the list and share links they handed
 * out on them stop working.
 */
const RESTRICT_CONSEQUENCES =
  " Records linked to this case also become visible only to them, and share links or external-review access that other members created for those records are revoked.";

/** T-105 (MEM-04) — today's behaviour: the owner and admins are not exempt. */
const RESTRICT_OWNER_VISIBILITY = ` ${RESTRICTED_CASE_OWNER_VISIBILITY}`;

const FALLBACK_MANAGE_REASON =
  "Only a workspace Owner or Admin, or the case owner, can change who has access to this case.";
const NO_WORKSPACE_REASON =
  "This case does not belong to a team workspace, so there is no one to give access to.";

function personLabel(p: { displayName?: string | null; email?: string | null }): string {
  return p.displayName?.trim() || p.email?.trim() || "Workspace member";
}

export function MatterAccessTab({
  caseId,
  teamId,
  caseOwnerUserId,
  viewer,
}: {
  caseId: string;
  teamId: string | null;
  caseOwnerUserId: string | null;
  viewer: MatterAccessViewer;
}) {
  const expansionCopy = useExpansionCopy();
  const { confirm } = useConfirmAction();
  const canManage = viewer.canManageAccess === true && teamId !== null;
  const manageReason =
    teamId === null
      ? NO_WORKSPACE_REASON
      : viewer.canManageAccess === true
        ? null
        : viewer.disabledReasons?.["manageAccess"] ?? FALLBACK_MANAGE_REASON;

  const [grants, setGrants] = useState<Load<Grant[]>>({ status: "loading" });
  const [teamGrants, setTeamGrants] = useState<TeamGrant[]>([]);
  const [serverRestricted, setServerRestricted] = useState(false);
  const [teamCandidates, setTeamCandidates] = useState<Load<TeamCandidate[]> | null>(null);
  const [selectedTeamId, setSelectedTeamId] = useState<string>("");
  const [members, setMembers] = useState<Load<TeamMemberRow[]> | null>(null);
  const [selected, setSelected] = useState<WorkspaceMember | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [failure, setFailure] = useState("");
  const [unconfirmed, setUnconfirmed] = useState(false);
  const feedbackRef = useRef<HTMLDivElement | null>(null);

  const readGrants = useCallback(async (): Promise<Grant[]> => {
    const res = (await apiFetch(`/v1/cases/${encodeURIComponent(caseId)}`, {
      method: "GET",
    })) as CaseDetailResponse;
    const rows = res.case.access ?? [];
    setTeamGrants(res.case.teamAccess ?? []);
    setServerRestricted(res.case.restricted === true || (res.case.restrictedAtUtc ?? null) !== null);
    setGrants({ status: "ready", data: rows });
    setUnconfirmed(false);
    return rows;
  }, [caseId]);

  const loadGrants = useCallback(() => {
    setGrants({ status: "loading" });
    readGrants().catch((err) => {
      setGrants({
        status: "failed",
        message: toSafeUserError(err, { message: "Who has access to this case could not be loaded." }).message,
      });
    });
  }, [readGrants]);

  const loadMembers = useCallback(() => {
    if (!canManage) {
      setMembers(null);
      return;
    }
    setMembers({ status: "loading" });
    apiFetch(`/v1/cases/${encodeURIComponent(caseId)}/team-members`, { method: "GET" })
      .then((res) => {
        setMembers({ status: "ready", data: (res as { items?: TeamMemberRow[] }).items ?? [] });
      })
      .catch((err) => {
        setMembers({
          status: "failed",
          message: toSafeUserError(err, { message: "Workspace members could not be loaded." }).message,
        });
      });
  }, [caseId, canManage]);

  useEffect(() => {
    loadGrants();
  }, [loadGrants]);

  useEffect(() => {
    loadMembers();
  }, [loadMembers]);

  // The teams this case may be granted to — decided by the server.
  const loadTeamCandidates = useCallback(() => {
    if (!canManage) {
      setTeamCandidates(null);
      return;
    }
    setTeamCandidates({ status: "loading" });
    apiFetch(`/v1/cases/${encodeURIComponent(caseId)}/team-access/candidates`, { method: "GET" })
      .then((res) => {
        setTeamCandidates({ status: "ready", data: (res as { items?: TeamCandidate[] }).items ?? [] });
      })
      .catch((err) => {
        setTeamCandidates({
          status: "failed",
          message: toSafeUserError(err, { message: "Collaboration Teams could not be loaded." }).message,
        });
      });
  }, [caseId, canManage]);

  useEffect(() => {
    loadTeamCandidates();
  }, [loadTeamCandidates]);

  const grantList = grants.status === "ready" ? grants.data : [];
  // A case is restricted by its flag (the server says so), its people list
  // OR a Collaboration Team grant. The flag alone is enough: after a
  // departure empties the list the case stays closed to the workspace, and
  // calling it "open to the whole workspace" would misinform its owner.
  const restricted = serverRestricted || grantList.length > 0 || teamGrants.length > 0;
  const restrictedToOwnerOnly = restricted && grantList.length === 0 && teamGrants.length === 0;
  const viewerIsOwner = caseOwnerUserId !== null && caseOwnerUserId === viewer.userId;
  const alreadyGranted = selected ? grantList.some((g) => g.userId === selected.userId) : false;

  const grantRefusal =
    viewer.canGrantAccess === false ? viewer.disabledReasons?.["grantAccess"] ?? manageReason : null;
  const grantDisabledReason = !canManage
    ? manageReason
    : grantRefusal
      ? grantRefusal
    : unconfirmed
      ? "Reload the page to confirm the last access change before making another."
      : grants.status !== "ready"
        ? "Wait for the current access list to load."
        : !selected
          ? "Choose a workspace member first."
          : alreadyGranted
            ? "This person already has individual access."
            : selected.userId === caseOwnerUserId
              ? "The case owner always has access."
              : null;

  const grant = useCallback(async () => {
    if (!selected || busy) return;
    setNotice("");
    setFailure("");
    if (!restricted) {
      const selfNote =
        viewerIsOwner || selected.userId === viewer.userId
          ? ""
          : " You are not on that list, so you will no longer be able to open this case unless you give yourself access too.";
      const ok = await confirm({
        title: expansionCopy.text("Restrict this case to named people?"),
        description:
          expansionCopy.text(`Right now every active member of this workspace can open this case. After ${selected.label} is given access, only the case owner and the people listed here can open it.` +
          RESTRICT_CONSEQUENCES +
          RESTRICT_OWNER_VISIBILITY +
          selfNote),
        confirmLabel: expansionCopy.text("Give access and restrict"),
        tone: "warning",
      });
      if (!ok) return;
    }
    setBusy("grant");
    let written = false;
    try {
      await apiFetch(`/v1/cases/${encodeURIComponent(caseId)}/access`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: selected.userId }),
      });
      written = true;
      const fresh = await readGrants();
      if (fresh.some((g) => g.userId === selected.userId)) {
        setNotice(`${selected.label} now has access to this case. The list was reloaded.`);
        setSelected(null);
      } else {
        setFailure(
          "Access was accepted, but the reloaded list does not show it. Reload the page before trying again.",
        );
      }
    } catch (err) {
      if (written) {
        setUnconfirmed(true);
        setFailure(
          "Access was given, but the list could not be reloaded to confirm it. You may no longer be able to open this case. Reload the page.",
        );
      } else {
        setFailure(toSafeUserError(err, { message: "Access could not be given." }).message);
      }
    } finally {
      setBusy(null);
      feedbackRef.current?.focus();
    }
  }, [busy, caseId, confirm, readGrants, restricted, selected, viewer.userId, viewerIsOwner, expansionCopy]);

  const revoke = useCallback(
    async (row: Grant) => {
      if (busy) return;
      setNotice("");
      setFailure("");
      const who = personLabel(row.user ?? {});
      // Removing the last entry reopens the case only when no team grant
      // keeps it restricted (the server's releaseRestrictionIfEmptyTx).
      const last = grantList.length === 1 && teamGrants.length === 0;
      const ok = await confirm({
        title: expansionCopy.text(`Remove ${who}'s access?`),
        description:
          expansionCopy.text(`${who} will no longer have individual access to this case.` +
          (last
            ? " This is the last individual grant, so every active member of the workspace will be able to open the case again."
            : "")),
        confirmLabel: expansionCopy.text("Remove access"),
        tone: "danger",
      });
      if (!ok) return;
      setBusy(row.id);
      let written = false;
      try {
        await apiFetch(
          `/v1/cases/${encodeURIComponent(caseId)}/access/${encodeURIComponent(row.id)}`,
          { method: "DELETE" },
        );
        written = true;
        const fresh = await readGrants();
        if (fresh.some((g) => g.id === row.id)) {
          setFailure(
            "The removal was accepted, but the reloaded list still shows it. Reload the page before trying again.",
          );
        } else {
          setNotice(`${who} no longer has individual access. The list was reloaded.`);
        }
      } catch (err) {
        if (written) {
          setUnconfirmed(true);
          setFailure(
            "The removal was sent, but the list could not be reloaded to confirm it. Reload the page.",
          );
        } else {
          setFailure(toSafeUserError(err, { message: "Access could not be removed." }).message);
        }
      } finally {
        setBusy(null);
        feedbackRef.current?.focus();
      }
    },
    [busy, caseId, confirm, grantList.length, readGrants, teamGrants.length, expansionCopy],
  );

  const grantTeam = useCallback(async () => {
    const team =
      teamCandidates?.status === "ready" ? teamCandidates.data.find((t) => t.id === selectedTeamId) : undefined;
    if (!team || busy) return;
    setNotice("");
    setFailure("");
    if (!restricted) {
      const ok = await confirm({
        title: expansionCopy.text("Restrict this case to a Collaboration Team?"),
        description:
          expansionCopy.text(`Right now every active member of this workspace can open this case. After ${team.name} is given access, only the case owner, the people listed here and that team's members can open it.` +
          RESTRICT_CONSEQUENCES +
          RESTRICT_OWNER_VISIBILITY),
        confirmLabel: expansionCopy.text("Give access and restrict"),
        tone: "warning",
      });
      if (!ok) return;
    }
    setBusy("team-grant");
    try {
      await apiFetch(`/v1/cases/${encodeURIComponent(caseId)}/team-access`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ collaborationTeamId: team.id }),
      });
      await readGrants();
      loadTeamCandidates();
      setSelectedTeamId("");
      setNotice(`${team.name} now has access to this case. The list was reloaded.`);
    } catch (err) {
      setFailure(toSafeUserError(err, { message: "Access could not be given to that team." }).message);
    } finally {
      setBusy(null);
      feedbackRef.current?.focus();
    }
  }, [busy, caseId, confirm, loadTeamCandidates, readGrants, restricted, selectedTeamId, teamCandidates, expansionCopy]);

  const revokeTeam = useCallback(
    async (row: TeamGrant) => {
      if (busy) return;
      setNotice("");
      setFailure("");
      const name = row.collaborationTeam.name;
      const last = teamGrants.length === 1 && grantList.length === 0;
      const ok = await confirm({
        title: expansionCopy.text(`Remove ${name}'s access?`),
        description:
          expansionCopy.text(`Members of ${name} will no longer be able to open this case through the team.` +
          (last ? " This is the last grant, so every active member of the workspace will be able to open the case again." : "")),
        confirmLabel: expansionCopy.text("Remove access"),
        tone: "danger",
      });
      if (!ok) return;
      setBusy(row.id);
      try {
        await apiFetch(
          `/v1/cases/${encodeURIComponent(caseId)}/team-access/${encodeURIComponent(row.collaborationTeam.id)}`,
          { method: "DELETE" },
        );
        await readGrants();
        loadTeamCandidates();
        setNotice(`${name} no longer has access through the team. The list was reloaded.`);
      } catch (err) {
        setFailure(toSafeUserError(err, { message: "The team's access could not be removed." }).message);
      } finally {
        setBusy(null);
        feedbackRef.current?.focus();
      }
    },
    [busy, caseId, confirm, grantList.length, loadTeamCandidates, readGrants, teamGrants.length, expansionCopy],
  );

  return (
    <div data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="app-panel app-panel__body case-detail-stack" data-matter-access-tab>
      <div className="app-panel__head-row">
        <h3>{expansionCopy.text("Who can open this case")}</h3>
      </div>

      <div
        ref={feedbackRef}
        tabIndex={-1}
        className="case-detail-stack"
        data-matter-access-feedback
      >
        {expansionCopy.text(notice ? (
          <p className="app-alert app-alert--ok" role="status">
            {notice}
          </p>
        ) : null)}
        {expansionCopy.text(failure ? (
          <p className="app-alert app-alert--danger" role="alert">
            {failure}
          </p>
        ) : null)}
      </div>

      {grants.status === "loading" ? (
        <p className="app-hint" role="status" data-matter-access-loading>{expansionCopy.text("Loading who has access…")}</p>
      ) : grants.status === "failed" ? (
        <div className="app-empty" data-tone="danger" role="alert" data-matter-access-error>
          <strong>{expansionCopy.text("Access list unavailable")}</strong>
          <p>{grants.message}</p>
          <button type="button" className="app-secondary-action" onClick={loadGrants}>{expansionCopy.text("Try again")}</button>
        </div>
      ) : restricted ? (
        <>
          {expansionCopy.text(restrictedToOwnerOnly ? (
            <p className="app-hint" data-matter-access-mode="restricted" data-matter-access-owner-only>{expansionCopy.text("This case is restricted and no one is on its access list right now, so only the case owner can open it. Give someone access to let them open it too.")}</p>
          ) : (
            <p className="app-hint" data-matter-access-mode="restricted">{expansionCopy.text("Only the case owner, the people below and the members of the Collaboration Teams below can open this case.")}</p>
          ))}
          <ul className="case-detail-rows" data-matter-access-grants>
            {grantList.map((g) => {
              const who = personLabel(g.user ?? {});
              return (
                <li
                  key={g.id}
                  className="app-inner-surface case-detail-row"
                  data-matter-access-grant={g.id}
                >
                  <strong>{who}</strong>
                  {g.user?.displayName && g.user?.email ? <span>{expansionCopy.text(" · ")}{g.user.email}</span> : null}
                  <small>{expansionCopy.text(" · added ")}{expansionCopy.text(formatUserDate(g.createdAt))}</small>
                  {expansionCopy.text(canManage ? (
                    <ReasonedActionButton
                      className="app-secondary-action app-secondary-action--danger"
                      data-matter-access-revoke={g.id}
                      busy={busy === g.id}
                      disabled={busy !== null || unconfirmed}
                      disabledReason={
                        unconfirmed
                          ? "Reload the page to confirm the last access change before making another."
                          : null
                      }
                      onClick={() => void revoke(g)}
                    >
                      {expansionCopy.text(busy === g.id ? "Removing…" : "Remove access")}
                    </ReasonedActionButton>
                  ) : null)}
                </li>
              );
            })}
          </ul>
          {expansionCopy.text(teamGrants.length > 0 ? (
            <ul className="case-detail-rows" data-matter-access-team-grants>
              {expansionCopy.text(teamGrants.map((g) => (
                <li key={g.id} className="app-inner-surface case-detail-row" data-matter-access-team-grant={g.id}>
                  <strong>{g.collaborationTeam.name}</strong>
                  <span>{expansionCopy.text(" · Collaboration Team")}</span>
                  {expansionCopy.text(g.collaborationTeam.status !== "ACTIVE" ? (
                    <span>{expansionCopy.text(" · archived — grants no access while archived")}</span>
                  ) : null)}
                  <small>{expansionCopy.text(" · added ")}{expansionCopy.text(formatUserDate(g.createdAt))}</small>
                  {expansionCopy.text(canManage ? (
                    <ReasonedActionButton
                      className="app-secondary-action app-secondary-action--danger"
                      data-matter-access-team-revoke={g.collaborationTeam.id}
                      busy={busy === g.id}
                      disabled={busy !== null}
                      disabledReason={null}
                      onClick={() => void revokeTeam(g)}
                    >
                      {expansionCopy.text(busy === g.id ? "Removing…" : "Remove access")}
                    </ReasonedActionButton>
                  ) : null)}
                </li>
              )))}
            </ul>
          ) : null)}
        </>
      ) : (
        <div className="app-empty" role="status" data-matter-access-mode="workspace">
          <strong>{expansionCopy.text("Open to the whole workspace")}</strong>
          <p>{expansionCopy.text("No one has been given individual access, so every active member of this workspace can open this case.")}</p>
        </div>
      )}

      {expansionCopy.text(canManage && grants.status === "ready" && !restricted ? (
        <section className="case-detail-stack" data-matter-access-members>
          <h4>{expansionCopy.text("Active workspace members")}</h4>
          {expansionCopy.text(members === null || members.status === "loading" ? (
            <p className="app-hint" role="status">{expansionCopy.text("Loading workspace members…")}</p>
          ) : members.status === "failed" ? (
            <p className="app-field-error" role="alert">
              {members.message}
            </p>
          ) : members.data.length === 0 ? (
            <p className="app-hint">{expansionCopy.text("This workspace has no active members.")}</p>
          ) : (
            <ul className="case-detail-rows">
              {expansionCopy.text(members.data.map((m) => (
                <li key={m.userId} className="case-detail-row">
                  <span>{expansionCopy.text(personLabel(m))}</span>
                  {expansionCopy.text(m.role ? <small>{expansionCopy.text(" · ")}{expansionCopy.text(identifierLabel(m.role))}</small> : null)}
                </li>
              )))}
            </ul>
          ))}
        </section>
      ) : null)}

      <section className="case-detail-stack" data-matter-access-grant-form>
        <h4>{expansionCopy.text("Give a workspace member access")}</h4>
        {expansionCopy.text(canManage ? (
          <WorkspaceMemberSelect
            id={`matter-access-member-${caseId}`}
            teamId={teamId}
            value={selected?.userId ?? null}
            onChange={setSelected}
            label={expansionCopy.text("Member to give access")}
            disabled={busy !== null}
          />
        ) : null)}
        <div>
          <ReasonedActionButton
            className="app-primary-action"
            data-matter-access-grant
            busy={busy === "grant"}
            disabled={grantDisabledReason !== null}
            disabledReason={grantDisabledReason}
            onClick={() => void grant()}
          >
            {expansionCopy.text(busy === "grant" ? "Giving access…" : "Give access")}
          </ReasonedActionButton>
        </div>
      </section>

      {expansionCopy.text(canManage ? (
        <section className="case-detail-stack" data-matter-access-team-form>
          <h4>{expansionCopy.text("Give a Collaboration Team access")}</h4>
          {expansionCopy.text(teamCandidates === null || teamCandidates.status === "loading" ? (
            <p className="app-hint" role="status">{expansionCopy.text("Loading Collaboration Teams…")}</p>
          ) : teamCandidates.status === "failed" ? (
            <p className="app-field-error" role="alert">
              {teamCandidates.message}
            </p>
          ) : teamCandidates.data.length === 0 ? (
            <p className="app-hint">{expansionCopy.text("No other active Collaboration Team in this workspace can be given access.")}</p>
          ) : (
            <>
              <label htmlFor={`matter-access-team-${caseId}`}>{expansionCopy.text("Collaboration Team")}</label>
              <AppListbox
                value={selectedTeamId}
                options={[
                  { value: "", label: filterOptionLabel("Choose a team", expansionCopy.locale) },
                  ...teamCandidates.data.map((t) => ({ value: t.id, label: t.name })),
                ]}
                onChange={(next) => setSelectedTeamId(next)}
                id={`matter-access-team-${caseId}`}
                disabled={busy !== null}
              />
              <div>
                <ReasonedActionButton
                  className="app-primary-action"
                  data-matter-access-team-grant
                  busy={busy === "team-grant"}
                  disabled={busy !== null || selectedTeamId === "" || grantRefusal !== null}
                  disabledReason={grantRefusal ?? (selectedTeamId === "" ? "Choose a Collaboration Team first." : null)}
                  onClick={() => void grantTeam()}
                >
                  {expansionCopy.text(busy === "team-grant" ? "Giving access…" : "Give team access")}
                </ReasonedActionButton>
              </div>
            </>
          ))}
        </section>
      ) : null)}
    </div>
  );
}
