"use client";
import { useBusinessCopy as useExpansionCopy } from "../../../../lib/business-copy/use-business-copy";

/**
 * Billing Summary section (Settings IA refactor 2026-07-17).
 *
 * A read-only SUMMARY of the billing reality for the active context —
 * plan, scope, renewal, seats and storage. Managing billing stays on the
 * dedicated `/billing` page via [Open Billing]: this section never offers
 * checkout, payment history, add-ons, cancellation or account selection, and
 * no value here is invented.
 *
 * BILLING PRODUCTION CLOSURE (2026-08-27) — the source is the CANONICAL
 * account projection.
 *
 * It read `/v1/billing/overview`, an aggregate spanning every billing account
 * the viewer touches, and then picked the active workspace out of it in the
 * browser. Two things were wrong with that: the response carried other payers'
 * commercial state to a page that only ever needed one account's, and the
 * capability filtering that decides whether a viewer may see an amount lives
 * in the account projection, not in the aggregate. This now resolves the ONE
 * account behind the active workspace and reads it — so a workspace
 * administrator who is not the payer sees the plan and nothing financial,
 * exactly as they do on `/billing`.
 */

import Link from "next/link";
import { useEffect, useState } from "react";

import { Button } from "../../../../components/ui/Button";
import { apiFetch } from "../../../../lib/api";
import { formatUserDateTime } from "../../../../lib/date";
import type { SettingsUiContext } from "../../../../lib/settings/settingsUiContext";
import {
  useActiveWorkspaceId,
  WorkspaceContextBanner,
} from "../../../../lib/platform-context";
import { useOptionalPlatformContext } from "../../../../lib/platform-context/PlatformContextProvider";
import {
  isOwnPersonalActiveSpace,
  notPayerCopy,
  resolveActiveSpacePayer,
} from "../../../../lib/billing/active-space-billing";

/** Only the fields this summary renders. Nothing else is read. */
type AccountSlice = {
  plan?: {
    currentPeriodEndUtc?: string | null;
    // PRO-N1-13 — read so a cancelling or past-due plan is never called "Renews".
    cancelAtPeriodEnd?: boolean;
    lifecycle?: string;
    graceEndsAtUtc?: string | null;
  } | null;
  usage?: {
    storage?: { state?: string; usedLabel?: string; limitLabel?: string } | null;
  } | null;
  collaboration?: { seats?: { used?: number; limit?: number } | null } | null;
};

/** PRO-N1-13 — display rows for the projection's non-renewing lifecycle states. */
const PERIOD_ROW_BY_LIFECYCLE: Record<string, (graceEndsAtUtc: string | null) => { label: string; value: string }> = {
  PAST_DUE: (graceEndsAtUtc) => ({
    label: "Payment overdue",
    value: graceEndsAtUtc ? `Access until ${formatUserDateTime(graceEndsAtUtc)}` : "Update your payment details in Billing",
  }),
  ACTION_REQUIRED: () => ({ label: "Status", value: "Needs attention — see Billing" }),
  CANCELLED: () => ({ label: "Status", value: "Ended — see Billing" }),
};

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  const expansionCopy = useExpansionCopy();
  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      className="flex items-center justify-between gap-4 py-2 text-[13px]"
      style={{ borderBottom: "1px solid var(--border-default, rgba(15,23,42,0.06))" }}
    >
      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ color: "var(--ink-secondary, #475569)" }}>{expansionCopy.text(label)}</span>
      <span style={{ color: "var(--ink-primary, #0f172a)", fontWeight: 600, textAlign: "right" }}>
        {value}
      </span>
    </div>
  );
}

export function BillingSection({ ui }: { ui: SettingsUiContext }) {
  const expansionCopy = useExpansionCopy();
  const activeWorkspaceId = useActiveWorkspaceId();
  const [account, setAccount] = useState<AccountSlice | null>(null);
  /*
   * R2-F-001 (free-user audit 0ea0) — WHOSE figures these are. The lookup
   * searched for an account of type "WORKSPACE", which /v1/billing/accounts
   * never returns (it lists PERSONAL and ORGANIZATION), so every team,
   * organization and joined personal workspace fell back to the viewer's OWN
   * personal account: a Free member read their 250 MB and renewal as the
   * workspace's. The payer is now resolved from the envelope (the shared
   * active-space billing rule), and financial rows come only from:
   *   - the PERSONAL account, in the viewer's own Personal Space;
   *   - the ORGANIZATION account of the active organization, when the server
   *     lists it for this viewer (they administer its billing).
   * Anywhere else: the plan rows and nothing financial.
   */
  const envelope = useOptionalPlatformContext()?.envelope ?? null;
  const ownPersonal = isOwnPersonalActiveSpace(envelope);
  const payer = resolveActiveSpacePayer(envelope);
  const payerOrgId = payer.kind === "ORGANIZATION" ? payer.organizationId : null;

  useEffect(() => {
    // PHASE 7 §10.G — re-resolve on workspace switch so the shown
    // plan/seats/storage belong to the currently-active workspace, not to a
    // snapshot taken under the prior one.
    let alive = true;
    setAccount(null);

    (async () => {
      const { accounts } = await apiFetch("/v1/billing/accounts");
      const list = (accounts ?? []) as Array<{ type: string; id: string }>;
      // The ONE account behind the active workspace, never a fallback to the
      // viewer's own. No such account: plan rows only.
      const target = ownPersonal
        ? list.find((a) => a.type === "PERSONAL")
        : payerOrgId
          ? list.find((a) => a.type === "ORGANIZATION" && a.id === payerOrgId)
          : undefined;
      if (!target) return;

      const projection = (await apiFetch(
        `/v1/billing/accounts/${target.type}/${target.id}`,
      )) as AccountSlice;
      if (alive) setAccount(projection);
    })().catch(() => {
      /* best-effort — a viewer without account visibility keeps the plan rows */
    });

    return () => {
      alive = false;
    };
    // `activeWorkspaceId` stays LAST: `phase-7-tenant-isolation` pins this
    // effect as re-running on workspace switch by matching `activeWorkspaceId]`,
    // and that property is exactly what the ordering preserves.
  }, [ownPersonal, payerOrgId, activeWorkspaceId]);

  const renewsAtUtc = account?.plan?.currentPeriodEndUtc ?? null;
  // PRO-N1-13 — the period end is a RENEWAL only for a plan that renews. The
  // SERVER's lifecycle (billing-account-projection) picks the words; this
  // only maps that display state to a row, deciding nothing.
  const periodRow: { label: string; value: string } | null =
    account?.plan?.cancelAtPeriodEnd === true
      ? renewsAtUtc
        ? { label: "Ends", value: formatUserDateTime(renewsAtUtc) }
        : null
      : (PERIOD_ROW_BY_LIFECYCLE[account?.plan?.lifecycle ?? ""]?.(account?.plan?.graceEndsAtUtc ?? null) ??
        (renewsAtUtc ? { label: "Renews", value: formatUserDateTime(renewsAtUtc) } : null));
  const storage =
    account?.usage?.storage?.state === "MEASURED" ? account.usage.storage : null;
  const seats = account?.collaboration?.seats?.limit ?? null;
  const members = account?.collaboration?.seats?.used ?? null;

  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} style={{ maxWidth: 720 }} data-cc-billing-section data-cc-billing-context={ui.billing.contextType}>
      {/* PHASE 7 §10.5 — billing is workspace-scoped; make the owning
          context explicit before any plan change. */}
      <WorkspaceContextBanner action={expansionCopy.text("Billing for")} />
      <Row label={expansionCopy.text("Current plan")} value={ui.billing.displayPlan} />
      <Row label={expansionCopy.text("Scope")} value={expansionCopy.text(ui.billing.scopeLabel)} />
      <Row label={expansionCopy.text("Workspace")} value={ui.activeWorkspaceName} />
      {expansionCopy.text(periodRow ? <Row label={periodRow.label} value={periodRow.value} /> : null)}
      {expansionCopy.text(seats !== null || members !== null ? (
        <Row
          label={expansionCopy.text("Seats")}
          value={
            members !== null && seats !== null
              ? `${members} of ${seats}`
              : String(members ?? seats)
          }
        />
      ) : null)}
      {expansionCopy.text(storage?.usedLabel && storage?.limitLabel ? (
        <Row label={expansionCopy.text("Storage")} value={`${storage.usedLabel} of ${storage.limitLabel}`} />
      ) : null)}

      {expansionCopy.text(payer.kind === "OTHER" ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          className="m-0 mt-3 text-[13px]"
          style={{ color: "var(--ink-secondary, #475569)" }}
          data-cc-billing-not-payer
        >
          {expansionCopy.text(notPayerCopy(payer))}
        </p>
      ) : null)}

      {expansionCopy.text(ui.billing.managedByOrgName ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          className="m-0 mt-3 text-[13px]"
          style={{ color: "var(--ink-secondary, #475569)" }}
        >
          {expansionCopy.text(ui.billing.contextType === "enterprise-contract"
            ? (expansionCopy.locale === "de" ? `Für die Abrechnung gilt der Organisationsvertrag von ${ui.billing.managedByOrgName}. Wenden Sie sich bei Fragen an die Administration Ihrer Organisation.` : `Managed under ${ui.billing.managedByOrgName}'s organization agreement. Contact your organization administrator for billing.`)
            : ui.billing.canManageBilling
              ? `Billing for ${ui.billing.managedByOrgName}.`
              : `Billing is managed by ${ui.billing.managedByOrgName}'s administrators.`)}
        </p>
      ) : null)}

      {expansionCopy.text(ui.billing.billingHref ? (
        <div className="mt-4">
          <Link href={ui.billing.billingHref}>
            <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} variant="secondary" size="sm" data-cc-open-billing>{expansionCopy.text("Open Billing")}</Button>
          </Link>
        </div>
      ) : null)}
    </div>
  );
}
