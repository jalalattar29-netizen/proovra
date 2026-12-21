"use client";
import { useEvidenceCopy as useExpansionCopy } from "../../../../../lib/evidence-copy/use-evidence-copy";

/**
 * Workspace member picker — the ACTIVE members of one workspace, read from the
 * canonical workspace member list (`GET /v1/teams/:id/members`), which pages,
 * searches in the database and never releases an address as a label.
 *
 * Used where an operator must choose a person inside the workspace that owns a
 * record (discussion thread assignment, evidence request reviewer). The server
 * remains the authority on whether the chosen person may be assigned; this
 * control only offers people the workspace itself lists as active.
 *
 * States are truthful: a refused or failed read is shown as a failure, never
 * as "no members".
 */

import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  identifierLabel,
  mapTeamRoleToCanonical,
  roleHasPermission,
  type Permission,
} from "@proovra/shared";

import { apiFetch } from "../../../../../lib/api";
import { toSafeUserError } from "../../../../../lib/feedback/toSafeUserError";
import { AppListbox } from "../../../../../components/app-primitives";

export type WorkspaceMember = {
  userId: string;
  label: string;
  role: string;
};

type MembersPage = {
  members: Array<{ userId: string; label?: string | null; role: string; status: string }>;
  nextCursor: string | null;
};

export type MemberListState =
  | { status: "loading" }
  | { status: "ready"; members: WorkspaceMember[]; nextCursor: string | null }
  | { status: "failed"; message: string };

const PAGE_SIZE = 100;

function membersUrl(teamId: string, search: string, cursor: string | null): string {
  const qs = new URLSearchParams({ status: "ACTIVE", limit: String(PAGE_SIZE) });
  if (search) qs.set("q", search);
  if (cursor) qs.set("cursor", cursor);
  return `/v1/teams/${encodeURIComponent(teamId)}/members?${qs.toString()}`;
}

/**
 * R1-F-05 — a picker for a duty the server only lets some roles hold (thread
 * assignment needs `evidence_request.review`; a Viewer is refused 422
 * `assignee_not_eligible`) offers only members whose canonical role holds
 * that permission. A role the matrix does not know is kept: the server stays
 * the authority and its refusal is named.
 */
const WORKSPACE_ROLES = ["OWNER", "ADMIN", "MEMBER", "VIEWER"] as const;
type WorkspaceRole = (typeof WORKSPACE_ROLES)[number];

export function memberHoldsPermission(role: string, permission: Permission): boolean {
  if (!(WORKSPACE_ROLES as readonly string[]).includes(role)) return true;
  return roleHasPermission(mapTeamRoleToCanonical(role as WorkspaceRole), permission);
}

function project(page: MembersPage): WorkspaceMember[] {
  return (page.members ?? [])
    .filter((m) => m.status === "ACTIVE")
    .map((m) => ({ userId: m.userId, label: m.label || "Workspace member", role: m.role }));
}

/**
 * First page of ACTIVE members. Also used to put a name to a stored assignee
 * id; when the person is not on the first page the caller falls back to a
 * neutral label rather than guessing.
 */
export function useWorkspaceMembers(teamId: string | null, search = ""): {
  state: MemberListState;
  loadMore: () => void;
  loadingMore: boolean;
} {
  const [state, setState] = useState<MemberListState>({ status: "loading" });
  const [loadingMore, setLoadingMore] = useState(false);
  const generation = useRef(0);

  useEffect(() => {
    const current = ++generation.current;
    if (!teamId) {
      setState({ status: "failed", message: "This record has no workspace, so no members can be listed." });
      return;
    }
    setState({ status: "loading" });
    void apiFetch(membersUrl(teamId, search, null))
      .then((page) => {
        if (current !== generation.current) return;
        setState({ status: "ready", members: project(page as MembersPage), nextCursor: (page as MembersPage).nextCursor ?? null });
      })
      .catch((error) => {
        if (current !== generation.current) return;
        setState({
          status: "failed",
          message: toSafeUserError(error, { message: "Workspace members could not be loaded." }).message,
        });
      });
  }, [teamId, search]);

  const loadMore = useCallback(() => {
    if (!teamId || state.status !== "ready" || !state.nextCursor || loadingMore) return;
    const current = generation.current;
    setLoadingMore(true);
    void apiFetch(membersUrl(teamId, search, state.nextCursor))
      .then((page) => {
        if (current !== generation.current) return;
        setState((prev) => {
          if (prev.status !== "ready") return prev;
          const seen = new Set(prev.members.map((m) => m.userId));
          const added = project(page as MembersPage).filter((m) => !seen.has(m.userId));
          return { status: "ready", members: [...prev.members, ...added], nextCursor: (page as MembersPage).nextCursor ?? null };
        });
      })
      .catch((error) => {
        if (current !== generation.current) return;
        setState({
          status: "failed",
          message: toSafeUserError(error, { message: "More workspace members could not be loaded." }).message,
        });
      })
      .finally(() => {
        if (current === generation.current) setLoadingMore(false);
      });
  }, [teamId, search, state, loadingMore]);

  return { state, loadMore, loadingMore };
}

export function WorkspaceMemberSelect({
  teamId,
  value,
  onChange,
  label,
  id,
  disabled = false,
  requiredPermission,
}: {
  teamId: string | null;
  value: string | null;
  onChange: (member: WorkspaceMember) => void;
  label: string;
  /** id given to the listbox trigger so a parent can move focus to it. */
  id: string;
  disabled?: boolean;
  /** R1-F-05 — offer only members whose role holds this permission. */
  requiredPermission?: Permission;
}) {
  const expansionCopy = useExpansionCopy();
  const labelId = useId();
  const searchId = useId();
  const [draft, setDraft] = useState("");
  const [search, setSearch] = useState("");
  const { state, loadMore, loadingMore } = useWorkspaceMembers(teamId, search);
  const listed = state.status === "ready" ? state.members : [];
  const members = requiredPermission
    ? listed.filter((m) => memberHoldsPermission(m.role, requiredPermission))
    : listed;

  return (
    <div data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="evidence-lifecycle__field" data-workspace-member-select>
      <label data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-dialog-field__label" htmlFor={searchId}>{expansionCopy.text("Search members")}</label>
      <div className="evidence-lifecycle__actions">
        <input
          id={searchId}
          type="search"
          className="app-form-input"
          value={draft}
          disabled={disabled}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              setSearch(draft.trim());
            }
          }}
        />
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          type="button"
          className="app-secondary-action"
          disabled={disabled}
          onClick={() => setSearch(draft.trim())}
        >{expansionCopy.text("Search")}</button>
      </div>
      <span id={labelId} className="evidence-detail-dialog-field__label">
        {label}
      </span>
      {expansionCopy.text(state.status === "loading" ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-hint" role="status">{expansionCopy.text("Loading workspace members…")}</p>
      ) : state.status === "failed" ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-field-error" role="alert" data-workspace-member-select-error>
          {expansionCopy.text(state.message)}
        </p>
      ) : members.length === 0 ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-hint" data-workspace-member-select-empty>
          {expansionCopy.text(listed.length > 0
            ? "No listed member's role can take this assignment."
            : search
              ? "No active workspace member matches this search."
              : "This workspace has no active members to choose from.")}
        </p>
      ) : (
        <AppListbox
          id={id}
          ariaLabelledby={labelId}
          value={value}
          placeholder={expansionCopy.text("Choose a member")}
          disabled={disabled}
          options={members.map((m) => ({
            value: m.userId,
            label: m.label,
            description: identifierLabel(m.role),
          }))}
          onChange={(userId) => {
            const member = members.find((m) => m.userId === userId);
            if (member) onChange(member);
          }}
        />
      ))}
      {expansionCopy.text(state.status === "ready" && state.nextCursor ? (
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          type="button"
          className="app-ghost-action"
          disabled={disabled || loadingMore}
          onClick={loadMore}
        >
          {expansionCopy.text(loadingMore ? "Loading more members…" : "Show more members")}
        </button>
      ) : null)}
    </div>
  );
}

/** A stored assignee id, put into operator language. */
export function memberLabel(state: MemberListState, userId: string | null): string | null {
  if (!userId) return null;
  if (state.status !== "ready") return null;
  return state.members.find((m) => m.userId === userId)?.label ?? null;
}
