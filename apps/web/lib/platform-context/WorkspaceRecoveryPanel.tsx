"use client"; import { useOwnedPresentationCopy } from "../owned-presentation-copy";

/**
 * Workspace recovery panel.
 *
 * Rendered when `envelope.recoveryActions` is non-empty (the server
 * couldn't assemble a healthy workspace). NEVER a blank shell — it
 * surfaces a title, a bounded explanation, the server-provided recovery
 * CTAs (create personal workspace / create team / open settings / retry),
 * and the requestId for support correlation.
 *
 * (2026-07-21) Migrated off the bespoke `cc-page` chrome + raw <code>
 * requestId onto the canonical `ProovraSystemState`. The requestId now
 * flows through `ProovraSupportReference` (the only sanctioned trace-id
 * surface) instead of an ad-hoc <code> element.
 */

import { ProovraSystemState } from "../../components/feedback/ProovraSystemState";
import type { SystemStateAction } from "../../components/feedback/ProovraSystemState";
import { usePlatformContext } from "./PlatformContextProvider";

export function WorkspaceRecoveryPanel() { const ownedCopy = useOwnedPresentationCopy();
  const { envelope, state, refresh } = usePlatformContext();
  const recoveryActions = envelope?.recoveryActions ?? [];
  const requestId = envelope?.diagnostics?.requestId ?? null;
  const message =
    state.name === "FAILED"
      ? state.message
      : ownedCopy.text("Workspace setup is required to continue. Pick an option below or retry the request.");

  const actions: SystemStateAction[] = recoveryActions.map((action, i) => {
    const variant = i === 0 ? "primary" : "secondary";
    if (action.id === "retry") {
      return {
        label: recoveryActionLabel(action.id, action.label, ownedCopy),
        onClick: () => void refresh(),
        variant,
        testId: `workspace-recovery-action-${action.id}`,
      };
    }
    return {
      label: recoveryActionLabel(action.id, action.label, ownedCopy),
      href: action.href ?? undefined,
      variant,
      testId: `workspace-recovery-action-${action.id}`,
    };
  });

  return (
    <div data-workspace-recovery-panel>
      <ProovraSystemState
        kind="workspace-unavailable"
        context="authenticated"
        presentation="full-page"
        minHeight="70vh"
        testId="workspace-recovery"
        statusLabel={ownedCopy.text("Workspace setup required")}
        title={ownedCopy.text("Let's get you back into the product")}
        message={message}
        actions={actions}
        supportReference={requestId}
      />
    </div>
  );
}

function recoveryActionLabel(id: string, fallback: string, copy: ReturnType<typeof useOwnedPresentationCopy>): string {
  if (copy.locale !== "de") return fallback;
  switch (id) {
    case "create_personal_workspace": return copy.text("Create personal workspace");
    case "create_team": return copy.text("Create or join a team");
    case "open_settings": return copy.text("Open account settings");
    case "retry": return copy.text("Retry");
    default: return fallback;
  }
}
