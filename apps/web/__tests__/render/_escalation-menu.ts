/**
 * Monitoring → Escalations (2026-12-01): every row's moves live in ONE
 * Actions menu (AppRowMenu, `dataPrefix="escalation"`). These helpers open a
 * row's menu and pick an item, the way a person does.
 */
import { act, fireEvent } from "@testing-library/react";

/** The row's Actions trigger (the first row when no id is given). */
export function escalationMenuTrigger(escalationId?: string): HTMLButtonElement {
  const row = escalationId
    ? document.querySelector(`[data-escalation-row="${escalationId}"]`)
    : document.querySelector("[data-escalation-row]");
  const trigger = row?.querySelector("[data-escalation-row-menu-trigger]");
  if (!trigger) throw new Error("no escalation Actions trigger");
  return trigger as HTMLButtonElement;
}

/** Open a row's Actions menu. */
export async function openEscalationMenu(escalationId?: string): Promise<void> {
  const trigger = escalationMenuTrigger(escalationId);
  if (trigger.getAttribute("aria-expanded") === "true") return;
  await act(async () => {
    fireEvent.click(trigger);
  });
}

/** An item of the open menu ("open", "acknowledge", "reassign", "resolve", "suppress", "details"), or null. */
export function escalationMenuItem(key: string): HTMLButtonElement | null {
  return document.querySelector(`[data-escalation-row-action="${key}"]`);
}

/** Open the row's menu and choose an item. */
export async function chooseEscalationMove(key: string, escalationId?: string): Promise<void> {
  await openEscalationMenu(escalationId);
  const item = escalationMenuItem(key);
  if (!item) throw new Error(`no escalation menu item ${key}`);
  await act(async () => {
    fireEvent.click(item);
  });
}
