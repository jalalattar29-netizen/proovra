"use client";
import { useBusinessCopy as useExpansionCopy } from "../../../../lib/business-copy/use-business-copy";

/**
 * SETTINGS → WORKSPACE LIFECYCLE (members audit LIFE-01, LIFE-02, LIFE-07).
 *
 * How a Workspace ends is ONE server-projected policy (`team.lifecycle`, from
 * `resolveWorkspaceLifecyclePolicy`). This section renders it and never
 * decides it:
 *
 *   PERSONAL      an explanation and the way to close the account. No Close
 *                 Workspace, no Delete — a Personal Workspace ends only with
 *                 its account, and every plan lives on this same Workspace.
 *   ORGANIZATION  an explanation that the organization governs it.
 *   OWNED         (legacy) the canonical closure request, and ownership
 *                 transfer, for the owner only.
 *
 * There is no delete control for any kind. This used to live at the bottom of
 * Members & Access, where a Personal Workspace showed a Close button the
 * server always refused and a Delete that could destroy the workspace.
 */

import { useCallback, useEffect, useState } from "react";

import {
  describeWorkspaceLifecycle,
  type WorkspaceLifecyclePolicy,
} from "@proovra/shared";

import { apiFetch } from "../../../../lib/api";
import { toSafeUserError } from "../../../../lib/feedback/toSafeUserError";
import { ProovraSupportReference } from "../../../../components/feedback/ProovraSupportReference";
import { ClosedOwnedWorkspaces } from "../../teams/[id]/components/ClosedOwnedWorkspaces";
import { OwnershipOffers } from "../../teams/[id]/components/OwnershipOffers";
import { WorkspaceClosureCard } from "../../teams/[id]/components/WorkspaceClosureCard";
import { WorkspaceOwnershipTransferCard } from "../../teams/[id]/components/WorkspaceOwnershipTransferCard";

type WorkspaceLifecycleRead = {
  id: string;
  name?: string | null;
  canManageWorkspace?: boolean;
  lifecycle?: WorkspaceLifecyclePolicy;
};

type LoadState =
  | { status: "loading" }
  | { status: "ready"; workspace: WorkspaceLifecycleRead }
  | { status: "error"; title: string; message: string; reference?: string };

export function WorkspaceLifecycleSection({
  workspaceId,
  currentUserId,
  onOpenPrivacy,
  onPersonalWorkspaceOwner,
}: {
  workspaceId: string | null;
  currentUserId: string | null;
  /** Opens Settings → Privacy & data, where the account is closed. */
  onOpenPrivacy: () => void;
  /**
   * Members experience D — a standalone lifecycle page passes this to send a
   * Personal Workspace's OWNER straight to account closure instead of
   * rendering a page whose only content is a button there. Called once the
   * server has answered: an unreadable or foreign Workspace never redirects.
   */
  onPersonalWorkspaceOwner?: () => void;
}) {
  const expansionCopy = useExpansionCopy();
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!workspaceId) {
      setState({
        status: "error",
        title: "No workspace is selected",
        message: "Choose a workspace, then open its lifecycle again.",
      });
      return;
    }
    setState({ status: "loading" });
    try {
      const workspace = (await apiFetch(
        `/v1/teams/${workspaceId}`,
      )) as WorkspaceLifecycleRead;
      setState({ status: "ready", workspace });
    } catch (err) {
      const safe = toSafeUserError(err);
      setState({
        status: "error",
        title: safe.title,
        message: safe.message,
        reference: safe.supportReference,
      });
    }
  }, [workspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  const redirectsPersonalOwner =
    onPersonalWorkspaceOwner !== undefined &&
    state.status === "ready" &&
    state.workspace.lifecycle?.kind === "PERSONAL" &&
    state.workspace.canManageWorkspace === true;
  useEffect(() => {
    if (redirectsPersonalOwner) onPersonalWorkspaceOwner?.();
  }, [redirectsPersonalOwner, onPersonalWorkspaceOwner]);

  if (state.status === "loading" || redirectsPersonalOwner) {
    return (
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} role="status" className="app-table__muted" data-workspace-lifecycle-loading>{expansionCopy.text("Loading this workspace’s lifecycle…")}</p>
    );
  }

  if (state.status === "error") {
    return (
      <div role="alert" data-workspace-lifecycle-error>
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ margin: "0 0 4px", fontWeight: 600 }}>{expansionCopy.text(state.title)}</p>
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-table__muted" style={{ margin: "0 0 8px" }}>
          {expansionCopy.text(state.message)}
        </p>
        <ProovraSupportReference reference={state.reference} compact />
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          type="button"
          className="app-secondary-action"
          onClick={() => void load()}
        >{expansionCopy.text("Try again")}</button>
        {/* PRO-T1-01 — a closed workspace answers this read with not-found;
            its owner of record still gets the Reopen door. */}
        <ClosedOwnedWorkspaces />
      </div>
    );
  }

  const { workspace } = state;
  const policy = workspace.lifecycle;
  if (!policy) {
    return (
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-table__muted" data-workspace-lifecycle-unknown>{expansionCopy.text("This workspace’s lifecycle isn’t available right now.")}</p>
    );
  }
  const isOwner = workspace.canManageWorkspace === true;
  const copy = describeWorkspaceLifecycle(policy, { isOwner });

  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      className="app-section-stack"
      data-workspace-lifecycle
      data-workspace-lifecycle-kind={policy.kind}
    >
      {expansionCopy.text(notice ? (
        // The transfer outcome lives OUTSIDE the owner-gated cards: a transfer
        // demotes the caller, the re-read flips `canManageWorkspace`, and the
        // card that produced the sentence unmounts (NEW-049).
        <div role="status" aria-live="polite" data-workspace-ownership-notice>
          {expansionCopy.text(notice)}
        </div>
      ) : null)}

      <div className="app-panel">
        <div className="app-panel__head">
          <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-panel__title">{expansionCopy.text(copy.title)}</h3>
        </div>
        <div className="app-panel__body">
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-table__muted" style={{ margin: "0 0 10px" }}>
            {expansionCopy.text(copy.explanation)}
          </p>
          {/* Only the owner closes the account a Personal Workspace ends with;
              a collaborator is never offered their OWN account's closure. */}
          {expansionCopy.text(policy.nextAction === "CLOSE_ACCOUNT" && isOwner ? (
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="app-secondary-action"
              onClick={onOpenPrivacy}
              data-action="open-account-closure"
            >{expansionCopy.text("Go to Close account")}</button>
          ) : null)}
        </div>
      </div>

      {policy.kind === "OWNED" && isOwner ? (
        <div className="app-grid-panels app-grid-panels--stretch">
          {policy.transferable ? (
            <WorkspaceOwnershipTransferCard
              teamId={workspace.id}
              teamName={workspace.name ?? "this workspace"}
              currentUserId={currentUserId}
              onTransferred={async (message) => {
                setNotice(message);
                await load();
              }}
            />
          ) : null}
          {policy.closable ? <WorkspaceClosureCard teamId={workspace.id} /> : null}
        </div>
      ) : null}
      {/* PRO-T1-06 — offers of ownership addressed to this person. */}
      <OwnershipOffers onAccepted={() => load()} />
      <ClosedOwnedWorkspaces />
    </div>
  );
}
