import { useMobileCopy } from "../mobile-copy";
/**
 * WORKSPACE OWNERSHIP TRANSFER — the native port of
 * `apps/web/app/(app)/teams/[id]/components/WorkspaceOwnershipTransferCard.tsx`.
 *
 *   GET  /v1/teams/:id/members?eligible=ownership_transfer&q&cursor&limit
 *   POST /v1/teams/:id/transfer-ownership  { newOwnerUserId, stepUp? }
 *
 * D46 — the candidates come from the SERVER's eligible list (ACTIVE, not the
 * owner), searched and paged there. The previous native sheet filtered the
 * roster page on screen, so on a workspace larger than one page every eligible
 * member after it could never be offered.
 *
 * Touch adaptation: the web's <select> is a list of rows with the chosen one
 * marked; the explicit confirmation step and the step-up are unchanged.
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { View } from "react-native";

import { apiFetch } from "../api";
import { toSafeUserError } from "../errors/safe-error";
import { theme } from "../theme/theme";
import { withStepUp } from "../product/step-up";
import {
  buildTransferCandidatesPath,
  buildWorkspaceTransferBody,
  buildWorkspaceTransferPath,
  parseTransferCandidates,
  transferDenialCopy,
  transferOutcome,
  type TransferCandidate,
  buildOwnershipOfferActionPath,
  buildOwnershipOfferPath,
  isPendingOwnershipOffer,
  ownershipOfferSentCopy,
  parsePendingOwnershipOffer,
  type OwnershipOffer,
} from "../product/workspace-people";
import { ProovraBadge, ProovraButton, ProovraCard, ProovraFormField, ProovraInput, ProovraListRow, ProovraText } from "./index";
import { StepUpSheet, useStepUp } from "./step-up-sheet";

type CandidateList =
  | { kind: "loading" }
  | { kind: "ready"; rows: TransferCandidate[]; nextCursor: string | null; total: number }
  | { kind: "failed"; message: string };

export function WorkspaceOwnershipTransferCard({
  teamId,
  teamName,
  currentUserId,
  onTransferred,
}: {
  teamId: string;
  teamName: string;
  currentUserId: string | null;
  /** Receives the outcome sentence; the parent keeps it, because a transfer demotes the actor and unmounts this card. */
  onTransferred: (notice: string) => void | Promise<void>;
}) {
  const mobileCopy = useMobileCopy();
  const [searchInput, setSearchInput] = useState("");
  const [query, setQuery] = useState("");
  const [list, setList] = useState<CandidateList>({ kind: "loading" });
  const [hasLoaded, setHasLoaded] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [target, setTarget] = useState<TransferCandidate | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const stepUp = useStepUp();

  // PRO-T1-06 - the owner's own pending offer, withdrawable until accepted.
  // An older API has no offer read: nothing is shown.
  const [pendingOffer, setPendingOffer] = useState<OwnershipOffer | null>(null);
  const loadPendingOffer = useCallback(async () => {
    try {
      const offer = parsePendingOwnershipOffer(await apiFetch(buildOwnershipOfferPath(teamId)));
      setPendingOffer(offer && offer.toUserId !== currentUserId ? offer : null);
    } catch {
      setPendingOffer(null);
    }
  }, [teamId, currentUserId]);
  useEffect(() => {
    void loadPendingOffer();
  }, [loadPendingOffer]);
  const withdrawOffer = useCallback(async () => {
    if (!pendingOffer) return;
    try {
      await apiFetch(buildOwnershipOfferActionPath(teamId, pendingOffer.id, "cancel"), { method: "POST", body: JSON.stringify({}) });
      setError(null);
    } catch (err) {
      setError(toSafeUserError(err, { message: "The offer could not be withdrawn." }).message);
    }
    await loadPendingOffer();
  }, [pendingOffer, teamId, loadPendingOffer]);

  useEffect(() => {
    const t = setTimeout(() => setQuery(searchInput.trim()), 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    const mine = ++seq.current;
    let live = true;
    setList({ kind: "loading" });
    apiFetch(buildTransferCandidatesPath(teamId, query, null))
      .then((d) => {
        if (!live || mine !== seq.current) return;
        setHasLoaded(true);
        setList({ kind: "ready", ...parseTransferCandidates(d, currentUserId) });
      })
      .catch((err) => {
        if (!live || mine !== seq.current) return;
        setList({
          kind: "failed",
          message: toSafeUserError(err, { message: "The members who can take ownership could not be loaded." }).message,
        });
      });
    return () => {
      live = false;
    };
  }, [teamId, query, currentUserId, reloadKey]);

  const loadMore = useCallback(async () => {
    if (list.kind !== "ready" || !list.nextCursor || loadingMore) return;
    const mine = seq.current;
    setLoadingMore(true);
    try {
      const page = parseTransferCandidates(
        await apiFetch(buildTransferCandidatesPath(teamId, query, list.nextCursor)),
        currentUserId,
      );
      if (mine !== seq.current) return;
      setList((prev) =>
        prev.kind === "ready" ? { kind: "ready", rows: [...prev.rows, ...page.rows], nextCursor: page.nextCursor, total: page.total } : prev,
      );
    } catch (err) {
      setError(toSafeUserError(err, { message: "More members could not be loaded. Try again." }).message);
    } finally {
      setLoadingMore(false);
    }
  }, [list, loadingMore, teamId, query, currentUserId]);

  const fail = useCallback((err: unknown) => setError(transferDenialCopy(err, toSafeUserError(err).message || null)), []);

  const transfer = useCallback(async () => {
    const chosen = target;
    if (!chosen) return;
    setError(null);
    setBusy(true);
    await stepUp.start(async (proof) => {
      const res = (await apiFetch(buildWorkspaceTransferPath(teamId), {
        method: "POST",
        body: JSON.stringify(withStepUp(buildWorkspaceTransferBody(chosen.userId), proof)),
      })) as unknown;
      setConfirming(false);
      setTarget(null);
      // PRO-T1-06 — an API with offer/accept answers 202 `pendingAcceptance`:
      // nothing moved yet; the recipient accepts (web or this app).
      const pending = isPendingOwnershipOffer(res);
      if (pending) await loadPendingOffer();
      await onTransferred(pending ? ownershipOfferSentCopy(chosen.label) : transferOutcome(chosen.label, teamName));
    }, fail);
    setBusy(false);
  }, [target, stepUp, teamId, teamName, onTransferred, fail, loadPendingOffer]);

  const rows = list.kind === "ready" ? list.rows : [];
  // Keep the chosen member selectable after a search that no longer lists them.
  const options = target && !rows.some((r) => r.userId === target.userId) ? [target, ...rows] : rows;
  const nobodyEligible = list.kind === "ready" && list.total === 0 && query === "" && !target;

  return (
    <ProovraCard testID="workspace-transfer-card">
      <ProovraText variant="h3" weight="semibold">
        {mobileCopy("Transfer ownership")}
      </ProovraText>
      <ProovraText variant="bodySm" color={theme.color.ink.secondary}>
        {mobileCopy("Hand this workspace to another active member. They become the owner and the billing owner; you stay a member. Evidence, cases and audit history are unaffected.")}
      </ProovraText>
      {pendingOffer ? (
        <View style={{ gap: theme.space.s1 }} testID="ownership-offer-pending">
          <ProovraText variant="label" color={theme.color.ink.secondary}>
            {mobileCopy("An ownership offer is waiting for the recipient's acceptance. Nothing changes until they accept.")}
          </ProovraText>
          <ProovraButton label={mobileCopy("Withdraw offer")} variant="ghost" fullWidth={false} onPress={() => void withdrawOffer()} />
        </View>
      ) : null}

      {list.kind === "loading" && !hasLoaded ? (
        <ProovraText variant="label" color={theme.color.ink.muted}>
          {mobileCopy("Loading the members who can take ownership…")}
        </ProovraText>
      ) : list.kind === "failed" ? (
        <View style={{ gap: theme.space.s1 }}>
          <ProovraText variant="label" color={theme.color.status.risk.fg}>
            {list.message}
          </ProovraText>
          <ProovraButton label={mobileCopy("Try again")} variant="ghost" fullWidth={false} disabled={busy} onPress={() => setReloadKey((k) => k + 1)} />
        </View>
      ) : nobodyEligible ? (
        <ProovraText variant="label" color={theme.color.ink.muted}>
          {mobileCopy("Invite another member first — ownership can only move to someone who is already an active member of this workspace.")}
        </ProovraText>
      ) : (
        <View style={{ gap: theme.space.s2 }}>
          <ProovraFormField label={mobileCopy("Find a member")}>
            <ProovraInput
              value={searchInput}
              onChangeText={setSearchInput}
              placeholder={mobileCopy("Search by name or email")}
              autoCapitalize="none"
              editable={!busy}
              accessibilityLabel={mobileCopy("Find a member")}
            />
          </ProovraFormField>
          <ProovraText variant="label" weight="semibold" color={theme.color.ink.secondary}>
            {mobileCopy("New owner")}
          </ProovraText>
          {target ? null : (
            <ProovraText variant="label" color={theme.color.ink.muted}>
              {mobileCopy("Select the new owner…")}
            </ProovraText>
          )}
          {options.map((c) => {
            const selected = target?.userId === c.userId;
            return (
              <ProovraListRow
                key={c.userId}
                title={c.label}
                onPress={
                  busy
                    ? undefined
                    : () => {
                        setTarget(c);
                        setConfirming(false);
                      }
                }
                trailing={selected ? <ProovraBadge label={mobileCopy("Selected")} tone="info" /> : undefined}
              />
            );
          })}
          <ProovraText variant="label" color={theme.color.ink.muted}>
            {list.kind === "loading"
              ? mobileCopy("Searching…")
              : list.kind === "ready" && list.total === 0
                ? mobileCopy("No active member matches that search.")
                : list.kind === "ready"
                  ? `Showing ${list.rows.length} of ${list.total} ${query ? "matching " : ""}member${list.total === 1 ? "" : "s"} who can take ownership`
                  : ""}
          </ProovraText>
          {list.kind === "ready" && list.nextCursor ? (
            <ProovraButton
              label={mobileCopy("Show more members")}
              variant="ghost"
              fullWidth={false}
              loading={loadingMore}
              disabled={busy}
              onPress={() => void loadMore()}
            />
          ) : null}

          {!confirming ? (
            <ProovraButton
              label={mobileCopy("Transfer ownership…")}
              variant="secondary"
              fullWidth={false}
              disabled={busy || !target}
              onPress={() => {
                setError(null);
                setConfirming(true);
              }}
            />
          ) : (
            <View
              testID="workspace-transfer-confirm"
              style={{
                gap: theme.space.s2,
                padding: theme.space.s3,
                borderRadius: theme.radius.md,
                borderWidth: 1,
                borderColor: theme.color.border.subtle,
              }}
            >
              <ProovraText variant="bodySm" color={theme.color.ink.secondary}>
                {`Transfer ${teamName} to ${target?.label ?? "the selected member"}? They gain owner-only controls, including closing this workspace, and billing ownership moves with them. You can only get it back if they transfer it to you.`}
              </ProovraText>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space.s2 }}>
                <ProovraButton
                  label={mobileCopy("Confirm transfer")}
                  variant="danger"
                  fullWidth={false}
                  loading={busy}
                  disabled={!target}
                  onPress={() => void transfer()}
                />
                <ProovraButton label={mobileCopy("Keep ownership")} variant="ghost" fullWidth={false} disabled={busy} onPress={() => setConfirming(false)} />
              </View>
            </View>
          )}
        </View>
      )}

      {busy || error ? (
        <ProovraText
          variant="label"
          color={error ? theme.color.status.risk.fg : theme.color.ink.muted}
        >
          {busy ? mobileCopy("Transferring ownership…") : error}
        </ProovraText>
      ) : null}

      <StepUpSheet
        challenge={stepUp.challenge}
        title={mobileCopy("Confirm transferring this workspace.")}
        busy={busy}
        onSubmit={(proof) => {
          setBusy(true);
          void stepUp.retry(proof, fail).finally(() => setBusy(false));
        }}
        onCancel={stepUp.dismiss}
      />
    </ProovraCard>
  );
}
