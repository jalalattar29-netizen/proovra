import { useMobileCopy } from "../mobile-copy";
/**
 * BILLING HISTORY — the web `BillingHistorySection` (StorageAndHistory.tsx):
 * the account-wide provider re-check, and each payment with the actions the
 * SERVER offers on it (Re-check, Cancel payment, Abandon payment attempt).
 *
 * Continuing an open purchase hands the customer a provider checkout, which is
 * the pending distribution-policy decision, so a check only returns a link on a
 * private build and every other build says where to finish instead.
 */
import React from "react";
import { View } from "react-native";

import { theme } from "../theme/theme";
import { ProovraButton, ProovraCard, ProovraLoadingState, ProovraText } from "./index";
import { ProovraEmpty } from "./patterns";
import {
  BILLING_PAGE_COPY as COPY,
  billingStatusLabel,
  attemptNeedsSupport,
  billingActivityNote,
  billingStatusTone,
  formatMoney,
  type AttemptState,
  type OpenPurchaseRow,
} from "../product/billing-account";
import type { PaymentRow } from "../product/billing";
import { billingDate } from "./billing-account-sections";

export type HistoryState =
  | { kind: "LOADING" }
  | { kind: "READY"; rows: PaymentRow[]; openPurchases?: OpenPurchaseRow[] }
  | { kind: "DENIED" }
  | { kind: "ERROR" };

/** What the last check said about one purchase. Kept across a refresh. */
export type AttemptNotice = {
  message: string;
  /** Null: this answer says nothing new about where the purchase stands. */
  state: AttemptState | null;
  resumeUrl: string | null;
  canAbandon: boolean;
};

export interface AttemptHandlers {
  onCheckAttempt: (attemptId: string) => void;
  onAbandonAttempt: (attemptId: string) => void;
  onContinueAttempt: (attemptId: string, url: string) => void;
  onSupport: () => void;
  attemptBusyId: string | null;
  attemptNotices: Readonly<Record<string, AttemptNotice>>;
}

/** The one set of recovery controls, on an activity row and on a refusal. */
export function BillingAttemptActions({
  attemptId,
  label,
  canRecheck,
  canAbandon,
  state,
  handlers,
}: {
  attemptId: string;
  label: string;
  canRecheck: boolean;
  canAbandon: boolean;
  state: string | null;
  handlers: AttemptHandlers;
}) {
  const mobileCopy = useMobileCopy();
  const notice = handlers.attemptNotices[attemptId];
  const locked = handlers.attemptBusyId !== null;
  const abandonable = canAbandon && (notice ? notice.canAbandon : true);
  const support = attemptNeedsSupport(notice?.state ?? state);
  return (
    <View style={{ gap: theme.space.s1 }}>
      {notice ? (
        <ProovraText variant="label" color={theme.color.ink.primary} testID={`billing-attempt-notice-${attemptId}`}>
          {notice.message}
        </ProovraText>
      ) : null}
      {canRecheck || abandonable || notice?.resumeUrl || support ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space.s2 }}>
          {notice?.resumeUrl ? (
            <ProovraButton
              label={mobileCopy("Continue checkout")}
              accessibilityLabel={`Continue checkout: ${label}`}
              fullWidth={false}
              disabled={locked}
              onPress={() => handlers.onContinueAttempt(attemptId, notice.resumeUrl as string)}
            />
          ) : null}
          {canRecheck ? (
            <ProovraButton
              label={mobileCopy("Check status")}
              accessibilityLabel={`Check status: ${label}`}
              variant="secondary"
              fullWidth={false}
              loading={handlers.attemptBusyId === attemptId}
              disabled={locked}
              onPress={() => handlers.onCheckAttempt(attemptId)}
            />
          ) : null}
          {abandonable ? (
            <ProovraButton
              label={mobileCopy("Abandon")}
              accessibilityLabel={`Abandon: ${label}`}
              variant="ghost"
              fullWidth={false}
              disabled={locked}
              onPress={() => handlers.onAbandonAttempt(attemptId)}
            />
          ) : null}
          {support ? (
            <ProovraButton
              label={mobileCopy("Contact support")}
              accessibilityLabel={`Contact support: ${label}`}
              variant="ghost"
              fullWidth={false}
              onPress={handlers.onSupport}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

export function BillingHistoryCard({
  state,
  accessKind,
  onRetry,
  onRecheckAccount,
  recheckBusy,
  onRecheckPayment,
  onCancelPayment,
  onAbandonPayment,
  rowBusyId,
  notice,
  attempts,
  resumeAllowed,
  canRecheck = true,
}: {
  state: HistoryState;
  accessKind: string;
  onRetry: () => void;
  onRecheckAccount: () => void;
  recheckBusy: boolean;
  onRecheckPayment: (row: PaymentRow) => void;
  onCancelPayment: (row: PaymentRow) => void;
  onAbandonPayment: (row: PaymentRow) => void;
  rowBusyId: string | null;
  notice: string | null;
  attempts: AttemptHandlers;
  resumeAllowed: boolean;
  /** B6-F-62 — the account-wide re-check needs BILLING_MANAGE (StorageAndHistory.tsx `canRecheck`). */
  canRecheck?: boolean;
}) {
  const mobileCopy = useMobileCopy();
  const title = (
    <ProovraText variant="h3" weight="semibold">
      {COPY.historyTitle}
    </ProovraText>
  );
  if (state.kind === "DENIED") {
    return (
      <ProovraCard testID="billing-history" style={{ gap: theme.space.s2 }}>
        {title}
        <ProovraText variant="bodySm" color={theme.color.ink.secondary}>
          {mobileCopy("Payment records for this account are visible to its billing owner.")}
        </ProovraText>
      </ProovraCard>
    );
  }
  if (state.kind === "ERROR") {
    return (
      <ProovraCard testID="billing-history" style={{ gap: theme.space.s2 }}>
        {title}
        <ProovraText variant="bodySm" color={theme.color.ink.secondary}>
          {mobileCopy("We could not load payment history just now.")}
        </ProovraText>
        <ProovraButton label={mobileCopy("Try again")} variant="secondary" fullWidth={false} onPress={onRetry} />
      </ProovraCard>
    );
  }
  const providerBacked = accessKind !== "CONTRACT";
  return (
    <ProovraCard testID="billing-history" style={{ gap: theme.space.s2 }}>
      {title}
      <ProovraText variant="label" color={theme.color.ink.secondary}>
        {providerBacked ? COPY.historyProviderSubtitle : COPY.historyContractSubtitle}
      </ProovraText>
      {providerBacked && canRecheck ? (
        <ProovraButton
          label={recheckBusy ? COPY.rechecking : COPY.recheck}
          accessibilityLabel={COPY.recheck}
          variant="secondary"
          fullWidth={false}
          disabled={recheckBusy}
          onPress={onRecheckAccount}
        />
      ) : null}
      {notice ? (
        <ProovraText variant="label" color={theme.color.ink.primary}>
          {notice}
        </ProovraText>
      ) : null}
      {state.kind === "READY" && (state.openPurchases?.length ?? 0) > 0 ? (
        <View testID="billing-activity" style={{ gap: theme.space.s2 }}>
          <ProovraText variant="bodySm" weight="semibold">
            {mobileCopy("Billing activity")}
          </ProovraText>
          <ProovraText variant="label" color={theme.color.ink.secondary}>
            {billingActivityNote(resumeAllowed)}
          </ProovraText>
          {state.openPurchases!.map((a) => (
            <View key={a.id} testID={`billing-activity-${a.id}`} style={{ gap: 2, paddingVertical: theme.space.s1, borderTopWidth: 1, borderTopColor: theme.color.border.subtle }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", gap: theme.space.s2 }}>
                <ProovraText variant="bodySm" weight="semibold" numberOfLines={2} style={{ flex: 1 }}>
                  {a.description}
                </ProovraText>
                <ProovraText variant="label" weight="semibold">
                  {a.statusLabel}
                </ProovraText>
              </View>
              <ProovraText variant="label" color={theme.color.ink.secondary}>
                {[a.providerLabel, a.createdAtUtc ? `Started ${billingDate(a.createdAtUtc)}` : null].filter(Boolean).join(" · ")}
              </ProovraText>
              <ProovraText variant="label" color={theme.color.ink.secondary}>
                {a.explanation}
              </ProovraText>
              <BillingAttemptActions
                attemptId={a.id}
                label={a.description}
                canRecheck={a.canRecheck}
                canAbandon={a.canAbandon}
                state={a.state}
                handlers={attempts}
              />
            </View>
          ))}
        </View>
      ) : null}
      {state.kind === "LOADING" ? (
        <ProovraLoadingState label={mobileCopy("Loading payments")} />
      ) : state.rows.length === 0 ? (
        <ProovraEmpty
          presence="inline"
          title={mobileCopy("No payments yet")}
          purpose={
            (state.openPurchases?.length ?? 0) > 0
              ? "No payment has been completed on this account yet. The purchases above appear here once the provider confirms a payment."
              : "Payments for this account will appear here."
          }
        />
      ) : (
        state.rows.map((p) => {
          const busy = rowBusyId === p.id;
          return (
            <View key={p.id} style={{ gap: 4, paddingVertical: theme.space.s2, borderTopWidth: 1, borderTopColor: theme.color.border.subtle }} testID={`billing-payment-${p.id}`}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", gap: theme.space.s2 }}>
                <ProovraText variant="bodySm" weight="semibold" numberOfLines={2} style={{ flex: 1 }}>
                  {p.description}
                </ProovraText>
                <ProovraText variant="label" weight="semibold" color={theme.color.status[billingStatusTone(p.status)].fg}>
                  {billingStatusLabel(p.status)}
                </ProovraText>
              </View>
              <ProovraText variant="label" color={theme.color.ink.muted}>
                {[
                  billingDate(p.occurredAtIso) ?? "Date unavailable",
                  p.providerLabel ?? "—",
                  // Absent is NOT zero: a withheld amount is shown as a dash.
                  formatMoney(p.amountCents, p.currency) ?? "—",
                ].join(" · ")}
              </ProovraText>
              {p.canRecheck || p.canCancel || p.canAbandon ? (
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space.s2 }}>
                  {p.canRecheck ? (
                    <ProovraButton
                      label={mobileCopy("Re-check")}
                      accessibilityLabel={`Re-check payment: ${p.description}`}
                      variant="secondary"
                      fullWidth={false}
                      loading={busy}
                      disabled={rowBusyId !== null}
                      onPress={() => onRecheckPayment(p)}
                    />
                  ) : null}
                  {p.canCancel ? (
                    <ProovraButton
                      label={mobileCopy("Cancel payment")}
                      accessibilityLabel={`Cancel payment: ${p.description}`}
                      variant="secondary"
                      fullWidth={false}
                      disabled={rowBusyId !== null}
                      onPress={() => onCancelPayment(p)}
                    />
                  ) : null}
                  {p.canAbandon ? (
                    <ProovraButton
                      label={mobileCopy("Abandon payment attempt")}
                      accessibilityLabel={`Abandon payment attempt: ${p.description}`}
                      variant="secondary"
                      fullWidth={false}
                      disabled={rowBusyId !== null}
                      onPress={() => onAbandonPayment(p)}
                    />
                  ) : null}
                </View>
              ) : null}
            </View>
          );
        })
      )}
    </ProovraCard>
  );
}
