"use client";
import { controlText } from "../../../../lib/customer-control-labels";
import { useBusinessCopy as useExpansionCopy } from "../../../../lib/business-copy/use-business-copy";

/**
 * Privacy section (Settings IA refactor 2026-07-17) — former
 * `/settings/privacy` page body, mounted inside the unified Settings
 * workspace. Behavior unchanged.
 *
 * Privacy & Legal Records (2026-07-16 Settings IA remediation).
 *
 * Account-relevant privacy content ONLY:
 *
 *   A. Cookie preferences — manage via the consent modal; the latest
 *      recorded consent (version + timestamp + categories) is shown.
 *   B. Legal acceptance history — a STRUCTURED list from
 *      GET /v1/users/legal-acceptance, with the semantic TYPE made
 *      explicit per record. Consent, contract acceptance, and
 *      acknowledgement are legally distinct and are never conflated:
 *        terms   → Contract acceptance
 *        privacy → Acknowledgement
 *        cookies → Consent
 *      (The backend records rows only on explicit acceptance actions —
 *      never on merely viewing a policy.)
 *   C. Privacy actions — only REAL existing flows are linked (privacy
 *      requests). No invented deletion/export buttons: those flows do
 *      not exist in the product today.
 *   D. Essential references — Privacy Policy, Terms, Cookie Policy only.
 *      The full public legal library stays in the footer and the public
 *      Trust Center; the old ~25-link dump does not belong here.
 */

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { Button } from "../../../../components/ui/Button";
import {
  AppStatusText,
  type AppTone,
} from "../../../../components/app-primitives";
import { apiFetch } from "../../../../lib/api";
import { formatUserDateTime } from "../../../../lib/date";
import { openCookiePreferences } from "../../../../lib/consent";
import { WORKSPACE_PEOPLE_PATH } from "../../../../lib/navigation/workspacePeopleLocator";
import { useAuth } from "../../../providers";
import { toSafeUserError } from "../../../../lib/feedback/toSafeUserError";
import {
  StepUpVerify,
  extractStepUp,
  type StepUpMethods,
  type StepUpProof,
} from "../../security-center/components/PersonalSecuritySections";
// PHASE 12 VERTICAL A (2026-07-30) — server-authoritative legal acceptance
// status + the accept action that clears the 428 legal gate.
import { LegalAcceptanceStatusCard } from "./LegalAcceptanceStatusCard";
import { identifierLabel } from "@proovra/shared";

type LegalAcceptanceItem = {
  id: string;
  policyKey: string;
  policyVersion: string;
  acceptedAt: string;
  source?: string | null;
};

type CookieConsentRecord = {
  id: string;
  consentVersion: string;
  necessary: boolean;
  analytics: boolean;
  marketing: boolean;
  preferences: boolean;
  createdAt: string;
};

/**
 * Semantic classification per policy key — consent, contract acceptance,
 * and acknowledgement are NOT legally equivalent and are labeled apart.
 */
type PolicyPresentation = { title: string; acceptanceType: string };

const POLICY_PRESENTATION: Record<string, PolicyPresentation> = {
  terms: {
    title: "Terms of Service accepted",
    acceptanceType: "Contract acceptance",
  },
  privacy: {
    title: "Privacy notice acknowledged",
    acceptanceType: "Acknowledgement",
  },
  cookies: { title: "Cookie policy accepted", acceptanceType: "Consent" },
};

function presentPolicy(key: string): PolicyPresentation {
  return (
    POLICY_PRESENTATION[key] ?? {
      title: `${key} accepted`,
      acceptanceType: "Acceptance",
    }
  );
}

const muted: React.CSSProperties = {
  margin: 0,
  fontSize: 13,
  color: "var(--ink-secondary, #475569)",
};

type ExportRequestRow = {
  id: string;
  status: string;
  requestedAtUtc: string;
  completedAtUtc: string | null;
  expiresAtUtc: string | null;
  failureCode: string | null;
  packageSha256: string | null;
  downloadCount: number;
};

/**
 * The export lifecycle, said in colour as well as in words. READY is the one
 * state with something to do; PROCESSING and REQUESTED are waiting, not
 * problems; FAILED is a problem; EXPIRED and CANCELLED are neither.
 */
const EXPORT_STATUS_TONE: Record<string, AppTone> = {
  REQUESTED: "blue",
  PROCESSING: "blue",
  READY: "green",
  FAILED: "red",
  EXPIRED: "slate",
  CANCELLED: "slate",
};

const EXPORT_STATUS_LABEL: Record<string, string> = {
  REQUESTED: "Requested — queued for generation",
  PROCESSING: "Generating…",
  READY: "Ready to download",
  FAILED: "Failed",
  EXPIRED: "Expired",
  CANCELLED: "Cancelled",
};

function DataExportCard() {
  const expansionCopy = useExpansionCopy();
  const [rows, setRows] = useState<ExportRequestRow[] | null>(null);
  // F-25 — a failed read is not "no exports": it hid a READY package and
  // offered a request the server would refuse.
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [stepUpFor, setStepUpFor] = useState<
    null | { kind: "request" } | { kind: "download"; id: string }
  >(null);
  const [stepUpMethods, setStepUpMethods] = useState<StepUpMethods>(["reauth"]);
  const [stepUpMsg, setStepUpMsg] = useState("");

  const reload = useCallback(async () => {
    try {
      const res = (await apiFetch("/v1/identity/data-export", {
        method: "GET",
      })) as { requests: ExportRequestRow[] };
      setRows(res.requests ?? []);
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);

  const requestExport = useCallback(
    async (proof?: StepUpProof) => {
      setBusy(true);
      setError(null);
      setNotice(null);
      try {
        await apiFetch("/v1/identity/data-export", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(proof ? { stepUp: proof } : {}),
        });
        setStepUpFor(null);
        setNotice(
          "Export requested. Generation runs in the background — check back here; the package stays available for 7 days.",
        );
        await reload();
      } catch (err) {
        const su = extractStepUp(err);
        if (su) {
          setStepUpFor({ kind: "request" });
          setStepUpMethods(su.methods);
          setStepUpMsg(su.message);
          return;
        }
        const e = err as { body?: { error?: { code?: string; message?: string } } };
        setError(
          e.body?.error?.code === "export_request_active"
            ? (e.body.error.message ?? "An export is already active.")
            : toSafeUserError(err, { message: "Could not request the export." }).message,
        );
      } finally {
        setBusy(false);
      }
    },
    [reload],
  );

  const download = useCallback(
    async (id: string, proof?: StepUpProof) => {
      setBusy(true);
      setError(null);
      try {
        // F-25 — the file saved is the server's bytes, untouched, so its
        // SHA-256 is the checksum shown on the row. (Re-serialising the
        // parsed JSON is not guaranteed to reproduce them.)
        const pkg = (await apiFetch(`/v1/identity/data-export/${id}/download`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(proof ? { stepUp: proof } : {}),
        }, { rawText: true })) as string;
        const blob = new Blob([pkg], {
          type: "application/json",
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `proovra-account-export-${id}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        setStepUpFor(null);
        await reload();
      } catch (err) {
        const su = extractStepUp(err);
        if (su) {
          setStepUpFor({ kind: "download", id });
          setStepUpMethods(su.methods);
          setStepUpMsg(su.message);
          return;
        }
        setError(
          toSafeUserError(err, { message: "Could not download the export." }).message,
        );
      } finally {
        setBusy(false);
      }
    },
    [reload],
  );

  const active = rows?.find((r) =>
    ["REQUESTED", "PROCESSING", "READY"].includes(r.status),
  );

  return (
    <section data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="set-card" data-cc-privacy-export>
      <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Your data")}</h3>
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="set-card__sub">{expansionCopy.text("Request a copy of your personal account data — profile, login methods, preferences, consent records, account activity, sessions, and organization memberships. Evidence and organization records are excluded and remain available through their own authorized surfaces.")}</p>

      {expansionCopy.text(loadFailed ? (
        <div role="alert" style={{ ...muted, marginTop: 10 }} data-cc-export-load-failed>{expansionCopy.text("Your exports could not be loaded, so we can’t show whether one is ready or in progress.")}{expansionCopy.text(" ")}
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            type="button"
            className="app-secondary-action"
            onClick={() => void reload()}
            data-cc-export-retry
          >{expansionCopy.text("Try again")}</button>
        </div>
      ) : rows === null ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ ...muted, marginTop: 10 }}>{expansionCopy.text("Loading…")}</p>
      ) : rows.length === 0 ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ ...muted, marginTop: 10 }}>{expansionCopy.text("No exports requested yet.")}</p>
      ) : (
        <ul className="set-privacy__rows">
          {expansionCopy.text(rows.slice(0, 3).map((r) => (
            <li
              key={r.id}
              data-cc-export-row={r.status}
              className="set-privacy__export-row"
            >
              <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="set-privacy__export">
                <AppStatusText tone={EXPORT_STATUS_TONE[r.status] ?? "slate"} size="sm">
                  {expansionCopy.text(EXPORT_STATUS_LABEL[r.status] ?? identifierLabel(r.status))}
                </AppStatusText>
                <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="set-privacy__export-meta">{expansionCopy.text("Requested ")}{formatUserDateTime(r.requestedAtUtc)}
                  {expansionCopy.text(r.status === "READY" && r.completedAtUtc
                    ? ` · created ${formatUserDateTime(r.completedAtUtc)}`
                    : "")}
                  {expansionCopy.text(r.status === "READY" && r.expiresAtUtc
                    ? ` · expires ${formatUserDateTime(r.expiresAtUtc)}`
                    : "")}
                </span>
                {expansionCopy.text(r.status === "READY" && r.packageSha256 ? (
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                    className="set-privacy__export-meta"
                    style={{ overflowWrap: "anywhere" }}
                    data-cc-export-checksum
                  >{expansionCopy.text("SHA-256 of the downloaded file: ")}<code>{r.packageSha256}</code>
                  </span>
                ) : null)}
                {expansionCopy.text(r.status === "FAILED" ? (
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="set-privacy__export-meta">
                    {expansionCopy.text(r.failureCode === "generation_stalled"
                      ? "The export stopped before it finished. You can request a new one below."
                      : "The export could not be generated. You can request a new one below.")}
                  </span>
                ) : null)}
              </span>
              {expansionCopy.text(r.status === "READY" ? (
                <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                  variant="secondary"
                  size="sm"
                  onClick={() => void download(r.id)}
                  disabled={busy}
                  data-cc-export-download={r.id}
                >{expansionCopy.text("Download")}</Button>
              ) : null)}
            </li>
          )))}
        </ul>
      ))}

      {expansionCopy.text(!active && !loadFailed && rows !== null ? (
        <div className="mt-4">
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            type="button"
            className="app-secondary-action app-secondary-action--lg"
            onClick={() => void requestExport()}
            disabled={busy}
            aria-busy={busy || undefined}
            data-cc-export-request
          >
            {expansionCopy.text(busy ? "Requesting…" : "Request data export")}
          </button>
        </div>
      ) : null)}

      {expansionCopy.text(stepUpFor ? (
        <StepUpVerify
          title={
            expansionCopy.text(stepUpFor.kind === "request"
              ? "Confirm requesting a copy of your personal data."
              : "Confirm downloading your personal data export.")
          }
          methods={stepUpMethods}
          initialError={stepUpMsg}
          busy={busy}
          onSubmit={(proof) =>
            stepUpFor.kind === "request"
              ? void requestExport(proof)
              : void download(stepUpFor.id, proof)
          }
          onCancel={() => {
            setStepUpFor(null);
            setStepUpMsg("");
          }}
        />
      ) : null)}

      {expansionCopy.text(error ? (
        <div
          role="alert"
          className="mt-3 rounded-lg border px-3 py-2 text-[12px]"
          style={{
            borderColor: "rgba(179,38,30,0.35)",
            background: "rgba(179,38,30,0.06)",
            color: "#8f1d16",
          }}
        >
          {expansionCopy.text(error)}
        </div>
      ) : null)}
      {expansionCopy.text(notice ? (
        <div
          className="mt-3 rounded-lg border px-3 py-2 text-[12px]"
          style={{
            borderColor: "rgba(47,125,91,0.35)",
            background: "rgba(47,125,91,0.07)",
            color: "#215e44",
          }}
        >
          {expansionCopy.text(notice)}
        </div>
      ) : null)}
    </section>
  );
}

type ClosureBlocker = { code: string; message: string; count: number };
/** What closure WILL do to other people — shown before confirming, never blocking (LIFE-13). */
type ClosureConsequence = { code: string; message: string; count: number };

type ClosureRequestRow = {
  id: string;
  status: string;
  reason: string | null;
  blockersJson: string | null;
  requestedAtUtc: string;
  coolingOffEndsAtUtc: string | null;
  cancelledAtUtc: string | null;
  completedAtUtc: string | null;
  failureCode: string | null;
};

const CLOSURE_STATUS_LABEL: Record<string, string> = {
  REQUESTED: "Requested",
  BLOCKED: "Blocked — action needed",
  COOLING_OFF: "Scheduled — cancellation window open",
  SCHEDULED: "Scheduled",
  PROCESSING: "Closing…",
  COMPLETED: "Closed",
  CANCELLED: "Cancelled",
  FAILED: "Failed",
};

const CLOSURE_CANCELLABLE = ["REQUESTED", "BLOCKED", "COOLING_OFF", "SCHEDULED"];

/**
 * §7.2 — every stable blocker code maps to a DIRECT resolution action.
 * A blocker is never shown without a path to resolve it.
 */
const CLOSURE_BLOCKER_ACTION: Record<string, { label: string; href: string }> = {
  BILLING_SUBSCRIPTION_ACTIVE: { label: "Go to Billing", href: "/billing" },
  // PRO-N1-01 — a recurring storage add-on that still renews.
  BILLING_ADDON_ACTIVE: { label: "Go to Billing", href: "/billing" },
  // Review G1 — an unfinished checkout is finished or cancelled in Billing.
  BILLING_CHECKOUT_OPEN: { label: "Go to Billing", href: "/billing" },
  ORGANIZATION_OWNERSHIP_TRANSFER_REQUIRED: {
    label: "Transfer ownership",
    href: "/organizations",
  },
  // Members audit LIFE-13: only an ORGANIZATION workspace's other members
  // still block (a Personal or Owned workspace closes with the account).
  WORKSPACE_MEMBERS_ACTIVE: {
    label: "Manage workspace people",
    href: WORKSPACE_PEOPLE_PATH,
  },
  // Members ledger M9: an owned Organization ends through offboarding only.
  ORGANIZATION_OFFBOARDING_REQUIRED: {
    label: "Go to organizations",
    href: "/organizations",
  },
  LEGAL_HOLD_ACTIVE: { label: "Review evidence holds", href: "/evidence" },
};

function AccountClosureCard() {
  const expansionCopy = useExpansionCopy();
  const [state, setState] = useState<{
    request: ClosureRequestRow | null;
    blockers: ClosureBlocker[];
    consequences?: ClosureConsequence[];
    confirmationPhrase: string;
    coolingOffDays: number;
  } | null>(null);
  // F-25 — a failed read used to become "no request, no blockers": an open
  // COOLING_OFF request and its Cancel control vanished and the request form
  // came back. Now it says it could not load, and offers nothing else.
  const [loadFailed, setLoadFailed] = useState(false);
  const [phrase, setPhrase] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stepUpOpen, setStepUpOpen] = useState(false);
  const [stepUpMethods, setStepUpMethods] = useState<StepUpMethods>(["reauth"]);
  const [stepUpMsg, setStepUpMsg] = useState("");

  const reload = useCallback(async () => {
    try {
      const res = (await apiFetch("/v1/identity/account-closure", {
        method: "GET",
      })) as {
        request: ClosureRequestRow | null;
        blockers: ClosureBlocker[];
        consequences?: ClosureConsequence[];
        confirmationPhrase: string;
        coolingOffDays: number;
      };
      setState(res);
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);

  const requestClosure = useCallback(
    async (proof?: StepUpProof) => {
      setBusy(true);
      setError(null);
      try {
        // The typed phrase travels to the backend and is validated
        // SERVER-SIDE — no frontend confirmation boolean exists anywhere.
        await apiFetch("/v1/identity/account-closure", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            confirmation: phrase,
            ...(proof ? { stepUp: proof } : {}),
          }),
        });
        setStepUpOpen(false);
        setShowForm(false);
        setPhrase("");
        await reload();
      } catch (err) {
        const su = extractStepUp(err);
        if (su) {
          setStepUpOpen(true);
          setStepUpMethods(su.methods);
          setStepUpMsg(su.message);
          return;
        }
        const e = err as { body?: { error?: { code?: string; message?: string } } };
        const code = e.body?.error?.code;
        if (code === "closure_blocked") {
          setError(
            "Closure is blocked — resolve the items listed above and try again.",
          );
          await reload();
        } else if (code === "confirmation_mismatch") {
          setError(e.body?.error?.message ?? "The confirmation phrase does not match.");
        } else if (code === "closure_request_active") {
          setError("An account closure request is already open.");
          await reload();
        } else {
          setError(
            toSafeUserError(err, { message: "Could not request account closure." }).message,
          );
        }
      } finally {
        setBusy(false);
      }
    },
    [phrase, reload],
  );

  const cancelClosure = useCallback(
    async (id: string) => {
      setBusy(true);
      setError(null);
      try {
        await apiFetch(`/v1/identity/account-closure/${id}/cancel`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}",
        });
        await reload();
      } catch (err) {
        setError(
          toSafeUserError(err, { message: "Could not cancel the request." }).message,
        );
      } finally {
        setBusy(false);
      }
    },
    [reload],
  );

  const req = state?.request ?? null;
  // PRO-N1-12 — a BLOCKED request is not open (the server accepts a new one):
  // the card shows the LIVE blockers and the request form again, with a note
  // that the last request did not run, instead of a stale snapshot forever.
  const open =
    req !== null &&
    ["REQUESTED", "COOLING_OFF", "SCHEDULED", "PROCESSING"].includes(req.status);
  const lastBlocked = req !== null && req.status === "BLOCKED";
  const blockers = state?.blockers ?? [];
  const consequences = state?.consequences ?? [];
  const phraseExpected = state?.confirmationPhrase ?? "close my account";

  return (
    <section data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="set-card set-danger" data-cc-privacy-closure>
      <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="set-danger__title">{expansionCopy.text("Close account")}</h3>
      {/*
        B-07 (Free-user audit, 2026-11-14) — say what closure actually clears
        (account-closure.service.ts phase B: email, display, first and last
        name, photo, bio, country) instead of "anonymizes your personal
        details", which promised more than those columns.
      */}
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="set-card__sub" data-cc-closure-cleared>{expansionCopy.text("Closing your account signs you out everywhere and removes your login methods. After a ")}{expansionCopy.text(state?.coolingOffDays ?? 7)}{expansionCopy.text("-day cancellation window, your profile details are cleared: email address, display name, first and last name, photo, bio and country. Security and sign-in records linked to your account, such as past sign-in sessions and consent records, are not cleared. Evidence is never deleted by account closure — it stays governed by retention and legal-hold rules.")}</p>
      {/*
        D-07 (round 3, product decision 2026-11-15) — an already-public page
        keeps its URL and QR with the minimal verification result; withdrawn
        and never-published records stay that way; the withdrawal control is
        the record's own, where the person is allowed to use it.
      */}
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="set-card__sub" data-cc-closure-public-verification>{expansionCopy.text("Closing your account does not take down public verification. Each record’s verification page, and the links and QR codes in reports and packages you have issued, keep working for anyone who has them. The page shows only the verification result, never your files, reports, packages or private details. Pages you have withdrawn stay withdrawn, and records without a public page do not get one. Links you shared with named people stop working. To take a record’s verification page down, open the record and use “Withdraw page” in its verification page settings before you close your account (in a shared workspace, someone allowed to manage the page can do this).")}</p>

      {expansionCopy.text(loadFailed ? (
        <div role="alert" className="mt-3" style={muted} data-cc-closure-load-failed>{expansionCopy.text("The status of account closure could not be loaded, so we can’t show whether a closure is already scheduled.")}{expansionCopy.text(" ")}
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            type="button"
            className="app-secondary-action"
            onClick={() => void reload()}
            data-cc-closure-retry
          >{expansionCopy.text("Try again")}</button>
        </div>
      ) : state === null ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="mt-3" style={muted}>{expansionCopy.text("Loading…")}</p>
      ) : open && req ? (
        <div className="mt-3" data-cc-closure-status={req.status}>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ ...muted, color: "var(--ink-primary, #0f172a)" }}>
            {expansionCopy.text(CLOSURE_STATUS_LABEL[req.status] ?? identifierLabel(req.status))}
            {expansionCopy.text(req.status === "COOLING_OFF" && req.coolingOffEndsAtUtc
              ? ` — your account closes after ${formatUserDateTime(req.coolingOffEndsAtUtc)} unless you cancel.`
              : "")}
            {expansionCopy.text(req.status === "SCHEDULED" && req.coolingOffEndsAtUtc
              ? ` — your account closes no earlier than ${formatUserDateTime(req.coolingOffEndsAtUtc)}, and only once your cancelled billing has ended, unless you cancel.`
              : "")}
          </p>
          {expansionCopy.text(req.status === "BLOCKED" && req.blockersJson ? (
            <ul style={{ ...muted, margin: "6px 0 0", paddingLeft: 18 }}>
              {expansionCopy.text((JSON.parse(req.blockersJson) as ClosureBlocker[]).map((b) => {
                const action = CLOSURE_BLOCKER_ACTION[b.code];
                return (
                  <li key={b.code}>
                    {expansionCopy.text(b.message)}{expansionCopy.text(" ")}
                    {expansionCopy.text(action ? (
                      <Link data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                        href={action.href}
                        style={{
                          color: "var(--ink-primary, #0f172a)",
                          fontWeight: 600,
                          textDecoration: "underline",
                        }}
                      >
                        {expansionCopy.text(action.label)}{expansionCopy.text(" →")}</Link>
                    ) : null)}
                  </li>
                );
              }))}
            </ul>
          ) : null)}
          {expansionCopy.text(CLOSURE_CANCELLABLE.includes(req.status) ? (
            <div className="mt-3">
              <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                variant="secondary"
                size="sm"
                onClick={() => void cancelClosure(req.id)}
                loading={busy}
                disabled={busy}
                data-cc-closure-cancel
              >{expansionCopy.text("Cancel closure request")}</Button>
            </div>
          ) : null)}
        </div>
      ) : (
        <>
          {expansionCopy.text(lastBlocked ? (
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} role="status" className="mt-3" style={muted} data-cc-closure-last-blocked>{expansionCopy.text("Your last closure request did not go ahead, because something that prevents closure appeared during the waiting period. Your account was not closed.")}{expansionCopy.text(" ")}
              {expansionCopy.text(blockers.length > 0
                ? "Resolve the items below, then request closure again."
                : "Nothing blocks closure now; you can request it again.")}
            </p>
          ) : null)}
          {expansionCopy.text(consequences.length > 0 ? (
            <div className="mt-3" data-cc-closure-consequences>
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ ...muted, fontWeight: 600 }}>{expansionCopy.text("Closing your account also:")}</p>
              <ul style={{ ...muted, margin: "6px 0 0", paddingLeft: 18 }}>
                {expansionCopy.text(consequences.map((c) => (
                  <li key={c.code} data-cc-closure-consequence={c.code}>
                    {expansionCopy.text(c.message)}
                    {expansionCopy.text(c.code === "WORKSPACE_MEMBERS_LOSE_ACCESS"
                      ? ` (${c.count} ${c.count === 1 ? "person" : "people"})`
                      : "")}
                  </li>
                )))}
              </ul>
            </div>
          ) : null)}
          {expansionCopy.text(blockers.length > 0 ? (
            <div className="mt-3" data-cc-closure-blockers>
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ ...muted, fontWeight: 600 }}>{expansionCopy.text("These must be resolved before your account can close:")}</p>
              <ul style={{ ...muted, margin: "6px 0 0", paddingLeft: 18 }}>
                {expansionCopy.text(blockers.map((b) => {
                  const action = CLOSURE_BLOCKER_ACTION[b.code];
                  return (
                    <li key={b.code} data-cc-closure-blocker={b.code}>
                      {expansionCopy.text(b.message)}{expansionCopy.text(" ")}
                      {expansionCopy.text(action ? (
                        <Link data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                          href={action.href}
                          style={{
                            color: "var(--ink-primary, #0f172a)",
                            fontWeight: 600,
                            textDecoration: "underline",
                          }}
                          data-cc-closure-blocker-action={b.code}
                        >
                          {expansionCopy.text(action.label)}{expansionCopy.text(" →")}</Link>
                      ) : null)}
                    </li>
                  );
                }))}
              </ul>
            </div>
          ) : null)}

          {expansionCopy.text(blockers.length > 0 ? (
            // §7.2 — the UI never starts a closure request it already
            // knows the backend must refuse. The action stays visible but
            // disabled, with the reason right next to it.
            <div className="mt-4">
              <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                variant="secondary"
                size="sm"
                disabled
                aria-disabled="true"
                title={expansionCopy.text("Resolve the items above first.")}
                data-cc-closure-open-blocked
              >{expansionCopy.text("Close my account…")}</Button>
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ ...muted, marginTop: 6 }}>{expansionCopy.text("Resolve the items above to enable account closure.")}</p>
            </div>
          ) : !showForm ? (
            <div className="mt-4">
              <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                variant="secondary"
                size="sm"
                onClick={() => setShowForm(true)}
                disabled={busy}
                data-cc-closure-open
              >{expansionCopy.text("Close my account…")}</Button>
            </div>
          ) : (
            <div className="mt-4" data-cc-closure-form>
              <label data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                htmlFor="closure-confirm"
                style={{ ...muted, display: "block", marginBottom: 6 }}
              >{expansionCopy.text("Type ")}<strong>{phraseExpected}</strong>{expansionCopy.text(" to confirm.")}</label>
              <input
                id="closure-confirm"
                type="text"
                value={phrase}
                onChange={(e) => setPhrase(e.target.value)}
                autoComplete="off"
                className="w-full max-w-sm rounded-lg border px-3 py-2 text-[13px]"
                style={{ borderColor: "var(--border-default, rgba(15,23,42,0.15))" }}
              />
              <div className="mt-3 flex gap-2">
                <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                  variant="destructive"
                  size="sm"
                  onClick={() => void requestClosure()}
                  loading={busy}
                  disabled={
                    busy ||
                    phrase.trim().toLowerCase() !== phraseExpected
                  }
                  disabledReason={
                    !busy && phrase.trim().toLowerCase() !== phraseExpected
                      ? "Type the confirmation phrase exactly as shown to continue."
                      : undefined
                  }
                  data-cc-closure-submit
                >{expansionCopy.text("Request account closure")}</Button>
                <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setShowForm(false);
                    setPhrase("");
                    setError(null);
                  }}
                  disabled={busy}
                >{expansionCopy.text("Keep my account")}</Button>
              </div>
            </div>
          ))}
        </>
      ))}

      {expansionCopy.text(stepUpOpen ? (
        <StepUpVerify
          title={expansionCopy.text("Confirm closing your account.")}
          methods={stepUpMethods}
          initialError={stepUpMsg}
          busy={busy}
          onSubmit={(proof) => void requestClosure(proof)}
          onCancel={() => {
            setStepUpOpen(false);
            setStepUpMsg("");
          }}
        />
      ) : null)}

      {expansionCopy.text(error ? (
        <div
          role="alert"
          className="mt-3 rounded-lg border px-3 py-2 text-[12px]"
          style={{
            borderColor: "rgba(179,38,30,0.35)",
            background: "rgba(179,38,30,0.06)",
            color: "#8f1d16",
          }}
        >
          {expansionCopy.text(error)}
        </div>
      ) : null)}
    </section>
  );
}

/**
 * POLICY ACCEPTANCE HISTORY — the immutable record, disclosed on request.
 *
 * This rendered every row it was given, always open, under the status card
 * that says the same policies are current. On an account with a few years of
 * re-acceptances that is the longest thing on the page, and it is the part a
 * reader needs least often: the question "am I up to date?" is answered above
 * it. Collapsed by default, and bounded when opened.
 */
function PolicyHistory({
  acceptances,
}: {
  acceptances: LegalAcceptanceItem[] | null;
}) {
  const expansionCopy = useExpansionCopy();
  const [open, setOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const FIRST = 8;

  if (acceptances === null) {
    return (
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="set-privacy__muted" data-cc-privacy-acceptances-loading>{expansionCopy.text("Loading…")}</p>
    );
  }

  const shown = showAll ? acceptances : acceptances.slice(0, FIRST);

  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} data-cc-privacy-acceptances>
      <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
        type="button"
        className="app-secondary-action app-secondary-action--lg set-privacy__disclose"
        aria-expanded={open}
        aria-controls="privacy-acceptance-history"
        onClick={() => setOpen((v) => !v)}
        data-cc-privacy-history-toggle
      >
        {expansionCopy.text(open ? "Hide acceptance history" : "View acceptance history")}
        {expansionCopy.text(acceptances.length > 0 ? (
          <span className="set-privacy__count">{acceptances.length}</span>
        ) : null)}
      </button>

      {open ? (
        <div id="privacy-acceptance-history" className="set-privacy__history">
          {/* LEGAL MEANING, PRESERVED. A record exists only because the person
              took an explicit action; opening this list is not one of them. */}
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="set-privacy__muted">{expansionCopy.text("Records are written only when you explicitly accept — viewing a policy is never recorded as consent.")}</p>

          {acceptances.length === 0 ? (
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="set-privacy__muted">{expansionCopy.text("No acceptance records on this account yet.")}</p>
          ) : (
            <>
              <ul className="set-privacy__rows">
                {shown.map((item) => {
                  const p = presentPolicy(item.policyKey);
                  return (
                    <li
                      key={item.id}
                      data-cc-privacy-acceptance-row={item.policyKey}
                      className="set-privacy__row"
                    >
                      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="set-privacy__row-name">{expansionCopy.text(p.title)}</span>
                      <span className="set-privacy__row-kind">
                        {p.acceptanceType}
                      </span>
                      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="set-privacy__row-meta">{expansionCopy.text("v")}{item.policyVersion}
                      </span>
                      <span className="set-privacy__row-meta">
                        {formatUserDateTime(item.acceptedAt)}
                      </span>
                    </li>
                  );
                })}
              </ul>
              {expansionCopy.text(!showAll && acceptances.length > FIRST ? (
                <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                  type="button"
                  className="set-privacy__more"
                  onClick={() => setShowAll(true)}
                  data-cc-privacy-history-more
                >{expansionCopy.text("View ")}{expansionCopy.text(acceptances.length - FIRST)}{expansionCopy.text(" more")}</button>
              ) : null)}
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}

export function PrivacySection() {
  const expansionCopy = useExpansionCopy();
  const { user } = useAuth();
  const [acceptances, setAcceptances] = useState<LegalAcceptanceItem[] | null>(null);
  const [cookieConsent, setCookieConsent] = useState<CookieConsentRecord | null>(null);

  const loadAcceptances = useCallback(() => {
    if (!user?.id) return;
    apiFetch("/v1/users/legal-acceptance")
      .then((data: { items?: LegalAcceptanceItem[] }) =>
        setAcceptances(Array.isArray(data.items) ? data.items : []),
      )
      .catch(() => setAcceptances([]));
  }, [user?.id]);

  useEffect(() => {
    if (!user?.id) return;
    loadAcceptances();
    apiFetch("/v1/users/cookie-consent/latest")
      .then((data: { record?: CookieConsentRecord | null }) =>
        setCookieConsent(data.record ?? null),
      )
      .catch(() => setCookieConsent(null));
  }, [user?.id, loadAcceptances]);

  const [cookieBusy, setCookieBusy] = useState(false);
  const [cookieError, setCookieError] = useState<string | null>(null);

  /**
   * Open the canonical consent manager, and SAY SO when it does not open.
   *
   * The click used to be fire-and-forget: it dispatched an event and assumed
   * the dialog appeared. When the manager could not open one — it had not
   * built its DOM, an extension had blocked the script, initialisation had
   * failed — the person who asked got nothing at all, with no error anywhere.
   * "I click it and nothing happens" was the complete and literal behaviour.
   */
  const handleManageCookies = useCallback(async () => {
    setCookieBusy(true);
    setCookieError(null);
    const opened = await openCookiePreferences();
    setCookieBusy(false);
    if (!opened) {
      setCookieError(
        "Cookie preferences could not be opened. A browser extension or privacy setting may be blocking the consent manager — allow it for this site and try again.",
      );
    }
  }, []);

  const consentCategories = cookieConsent
    ? (
        [
          ["Necessary", cookieConsent.necessary],
          ["Preferences", cookieConsent.preferences],
          ["Analytics", cookieConsent.analytics],
          ["Marketing", cookieConsent.marketing],
        ] as const
      )
        .filter(([, on]) => on)
        .map(([label]) => controlText(label, expansionCopy.locale))
        .join(", ")
    : null;

  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="set-stack" data-cc-privacy>
      {/* A. PRIVACY PREFERENCES ------------------------------------------ */}
      <section className="set-card" data-cc-privacy-cookies>
        <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Privacy preferences")}</h3>
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="set-card__sub">{expansionCopy.text("Manage your cookie and consent preferences.")}</p>

        {expansionCopy.text(cookieConsent ? (
          <dl className="set-privacy__facts">
            <div>
              <dt data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Consent version")}</dt>
              <dd>{expansionCopy.text("v")}{cookieConsent.consentVersion}</dd>
            </div>
            <div>
              <dt data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Recorded")}</dt>
              <dd>{formatUserDateTime(cookieConsent.createdAt)}</dd>
            </div>
            <div>
              <dt data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Allowed categories")}</dt>
              <dd>{consentCategories || controlText("Necessary only", expansionCopy.locale)}</dd>
            </div>
          </dl>
        ) : (
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="set-privacy__muted">{expansionCopy.text("No cookie consent recorded on this account yet.")}</p>
        ))}

        {expansionCopy.text(cookieError ? (
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            role="alert"
            className="set-privacy__error"
            data-cc-privacy-cookies-error
          >
            {expansionCopy.text(cookieError)}
          </p>
        ) : null)}

        <div className="set-privacy__actions">
          {/* The ONE consent manager. `openCookiePreferences` dispatches to
              the handler installed by `CookieConsentInit` in the root layout,
              which opens the same preferences modal the public banner does —
              there is no second cookie implementation here. */}
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            type="button"
            className="app-secondary-action app-secondary-action--lg"
            onClick={() => void handleManageCookies()}
            disabled={cookieBusy}
            aria-busy={cookieBusy || undefined}
            data-cc-privacy-manage-cookies
          >
            {expansionCopy.text(cookieBusy ? "Opening…" : "Manage cookie preferences")}
          </button>
        </div>
      </section>

      {/* B. POLICIES & CONSENT -------------------------------------------- */}
      <section className="set-card" data-cc-privacy-policies>
        <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Policies & consent")}</h3>
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="set-card__sub">{expansionCopy.text("Review the policies currently accepted for this account and the history of recorded consent.")}</p>

        {/* Server-authoritative status — the resolution surface for the 428
            LEGAL_REACCEPT_REQUIRED gate that fronts billing and checkout. */}
        <LegalAcceptanceStatusCard onAccepted={loadAcceptances} />

        <PolicyHistory acceptances={acceptances} />
      </section>

      {/* C. YOUR DATA ------------------------------------------------------ */}
      <DataExportCard />

      {/* D. DANGER ZONE ---------------------------------------------------- */}
      <AccountClosureCard />

      {/* Real flows only — no invented deletion or export links. */}
      <section className="set-card" data-cc-privacy-references>
        <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Privacy actions & references")}</h3>
        <ul className="set-privacy__links">
          <li>
            <Link data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} href="/settings/legal/privacy-requests">{expansionCopy.text("Submit a privacy request")}</Link>
          </li>
          <li>
            <Link data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} href="/settings/legal/privacy">{expansionCopy.text("Privacy Policy")}</Link>
          </li>
          <li>
            <Link data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} href="/settings/legal/terms">{expansionCopy.text("Terms of Service")}</Link>
          </li>
          <li>
            <Link data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} href="/settings/legal/cookies">{expansionCopy.text("Cookie Policy")}</Link>
          </li>
        </ul>
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="set-privacy__muted">{expansionCopy.text("The full legal library (DPA, subprocessors, retention, disclosure policies, …) lives in the public Trust Center and the site footer.")}{expansionCopy.text(" ")}
          <a data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            href="/trust"
            target="_blank"
            rel="noopener noreferrer"
            data-cc-open-public-trust-center
          >{expansionCopy.text("Open public Trust Center ")}<span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} aria-hidden="true">{expansionCopy.text("↗")}</span>
          </a>{expansionCopy.text(" ")}{expansionCopy.text("(opens in a new tab — this app stays open).")}</p>
      </section>
    </div>
  );
}
