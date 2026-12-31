import { useMobileCopy } from "../../../src/mobile-copy";
/**
 * SETTINGS → WORKSPACE LIFECYCLE (mobile parity of the web section; members
 * audit LIFE-01/02/07).
 *
 * How the active Workspace ends is the server's `lifecycle` projection
 * (`resolveWorkspaceLifecyclePolicy`), rendered here and never decided here.
 * No Workspace kind has a delete control: a Personal Workspace closes only
 * with its account, an Organization Workspace through its organization's
 * offboarding, and a legacy owned one through the canonical closure request.
 */

import { Fragment, useCallback, useEffect, useState } from "react";
import { useRouter } from "expo-router";

import { describeWorkspaceLifecycle } from "@proovra/shared";

import { apiFetch } from "../../../src/api";
import { toSafeUserError } from "../../../src/errors/safe-error";
import { usePlatformContext } from "../../../src/product/platform-context";
import { useAuth } from "../../../src/auth-context";
import { theme } from "../../../src/theme/theme";
import {
  ProovraScreen,
  ProovraCard,
  ProovraText,
  ProovraButton,
  ProovraPageHeader,
  ProovraPageSection,
  ProovraLoadingState,
  ProovraErrorState,
} from "../../../src/ui";
import { WorkspaceOwnershipTransferCard } from "../../../src/ui/workspace-ownership-transfer";
import { WorkspaceClosureCard } from "../../../src/ui/workspace-closure-card";
import { OwnershipOffers } from "../../../src/ui/ownership-offers";
import {
  buildWorkspacePath,
  isWorkspaceOwner,
  parseWorkspaceOverview,
  type WorkspaceOverview,
} from "../../../src/product/workspace-people";
import { parseClosedOwnedWorkspaces, type ClosedOwnedWorkspace } from "../../../src/product/closure";

export default function WorkspaceLifecycleScreen() {
  const mobileCopy = useMobileCopy();
  const router = useRouter();
  const { context } = usePlatformContext();
  const { user } = useAuth();
  const teamId = context?.activeTeamId ?? null;

  const [overview, setOverview] = useState<WorkspaceOverview | null>(null);
  const [error, setError] = useState<{ message: string; requestId: string | null } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!teamId) return;
    setError(null);
    try {
      setOverview(parseWorkspaceOverview(await apiFetch(buildWorkspacePath(teamId))));
    } catch (err) {
      const safe = toSafeUserError(err);
      setError({ message: safe.message, requestId: safe.requestId ?? null });
    }
  }, [teamId]);

  useEffect(() => {
    void load();
  }, [load]);

  // PRO-NA-02 — closed workspaces this account owns of record: the only door
  // back to Reopen once closure has revoked the owner's own membership.
  const [closedOwned, setClosedOwned] = useState<ClosedOwnedWorkspace[]>([]);
  const [closedLoaded, setClosedLoaded] = useState(false);
  useEffect(() => {
    let cancelled = false;
    apiFetch("/v1/teams")
      .then((d) => {
        if (!cancelled) setClosedOwned(parseClosedOwnedWorkspaces(d));
      })
      .catch(() => {
        if (!cancelled) setClosedOwned([]);
      })
      .finally(() => {
        if (!cancelled) setClosedLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  const closedSection =
    closedOwned.length > 0 ? (
      <ProovraPageSection title={mobileCopy("Closed workspaces you own")}>
        {closedOwned.map((w) => (
          <Fragment key={w.id}>
            <ProovraText variant="bodySm" color={theme.color.ink.secondary}>
              {w.name ?? "Workspace"}
            </ProovraText>
            <WorkspaceClosureCard teamId={w.id} />
          </Fragment>
        ))}
      </ProovraPageSection>
    ) : null;

  const policy = overview?.lifecycle ?? null;
  const viewerIsOwner = overview ? isWorkspaceOwner(overview) : false;
  const copy = policy ? describeWorkspaceLifecycle(policy, { isOwner: viewerIsOwner }) : null;
  // Members experience D — a Personal Workspace has no lifecycle of its own.
  // Its owner is taken straight to account closure instead of a screen that
  // only forwards there; the history entry is replaced so Back does not bounce.
  // PRO-NA-02 — not while this account owns a closed workspace: this screen is
  // then the door to its Reopen.
  const redirectsPersonalOwner =
    policy?.kind === "PERSONAL" && viewerIsOwner && closedLoaded && closedOwned.length === 0;
  useEffect(() => {
    if (redirectsPersonalOwner) router.replace("/settings/privacy" as never);
  }, [redirectsPersonalOwner, router]);

  return (
    <ProovraScreen shell testID="settings-workspace-lifecycle">
      <ProovraPageHeader
        title={mobileCopy("Workspace lifecycle")}
        eyebrow="Settings"
        subtitle={mobileCopy("How this workspace ends. Workspaces are never deleted.")}
        secondaryActions={
          <ProovraButton label={mobileCopy("Back")} variant="ghost" fullWidth={false} onPress={() => router.back()} />
        }
      />

      {/* PRO-T1-06 - ownership offers addressed to this account. */}
      <OwnershipOffers onAccepted={() => load()} />
      {closedSection}
      {error ? (
        <ProovraErrorState message={error.message} requestId={error.requestId} onRetry={() => void load()} />
      ) : !overview || redirectsPersonalOwner || (policy?.kind === "PERSONAL" && viewerIsOwner && !closedLoaded) ? (
        <ProovraLoadingState />
      ) : !policy || !copy ? (
        <ProovraCard testID="workspace-lifecycle-unknown">
          <ProovraText variant="bodySm" color={theme.color.ink.secondary}>
            {mobileCopy("This workspace&rsquo;s lifecycle isn&rsquo;t available right now.")}
          </ProovraText>
        </ProovraCard>
      ) : (
        <>
          {notice ? (
            <ProovraCard testID="workspace-lifecycle-notice">
              <ProovraText variant="bodySm">{notice}</ProovraText>
            </ProovraCard>
          ) : null}

          <ProovraPageSection title={copy.title}>
            <ProovraCard testID={`workspace-lifecycle-${policy.kind.toLowerCase()}`}>
              <ProovraText variant="bodySm" color={theme.color.ink.secondary}>
                {copy.explanation}
              </ProovraText>
              {/* Only the owner closes the account a Personal Workspace ends
                  with; a collaborator is never offered their own closure. */}
              {policy.nextAction === "CLOSE_ACCOUNT" && viewerIsOwner ? (
                <ProovraButton
                  label={mobileCopy("Go to Close account")}
                  variant="secondary"
                  fullWidth={false}
                  onPress={() => router.push("/settings/privacy" as never)}
                />
              ) : null}
            </ProovraCard>
          </ProovraPageSection>

          {policy.kind === "OWNED" && isWorkspaceOwner(overview) && teamId ? (
            <ProovraPageSection title={mobileCopy("Owner actions")}>
              {policy.transferable ? (
                <WorkspaceOwnershipTransferCard
                  teamId={teamId}
                  teamName={overview.name ?? "this workspace"}
                  currentUserId={user?.id ?? null}
                  onTransferred={async (message) => {
                    setNotice(message);
                    await load();
                  }}
                />
              ) : null}
              {policy.closable ? <WorkspaceClosureCard teamId={teamId} /> : null}
            </ProovraPageSection>
          ) : null}
        </>
      )}
    </ProovraScreen>
  );
}
