"use client";
import { useEvidenceCopy as useExpansionCopy } from "../../../../../lib/evidence-copy/use-evidence-copy";

/**
 * PHASE 12B (Evidence Operations) — Provenance chain section.
 *
 * Product consumer for `GET /v1/provenance/:evidenceId`
 * (services/api/src/routes/capture-trust.routes.ts), rendered inside the
 * canonical Evidence detail Integrity surface.
 *
 * Authorization / isolation contract (all server-side — this component
 * holds ZERO policy authority):
 *   * The route resolves the workspace from the SERVER-held
 *     `currentWorkspaceId` pointer and then re-checks ACTIVE membership
 *     at request time. It refuses personal workspaces with the bounded
 *     `WORKSPACE_NOT_FOUND` denial. The component sends no workspace id
 *     and cannot widen the scope.
 *   * The route anchors the evidence to that workspace before projecting
 *     (`evidence.findFirst({ id, teamId })`) and answers 404 otherwise.
 *   * Every trust state rendered here comes verbatim from the server
 *     projection. Nothing is derived, inferred, or recomputed client-side.
 *
 * Custody linkage: the projection's server-countersignature and
 * time-anchor rows are read from the CustodyEvent ledger
 * (SIGNATURE_APPLIED / TIMESTAMP_APPLIED / OTS_APPLIED /
 * ANCHOR_PUBLISHED), so this section and the Custody tab describe the
 * same events — the section links across to the Custody timeline rather
 * than restating it.
 *
 * The component is keyed on the active workspace and drops any response
 * that arrives after a workspace switch (§10.3 stale-context rejection).
 */

import { useCallback, useEffect, useState } from "react";
import { Link2, ShieldCheck } from "lucide-react";

import {
  TSA_PROOF_STATUS_LABELS,
  TSA_UNVALIDATED_CLAIM_QUALIFIER,
  captureCompletenessNote,
  captureCompletenessRows,
  parseTsaProofStatus,
  readOtsAnchoringView,
  type CaptureManifestFacts,
  type ProvenanceChain,
} from "@proovra/shared";

/**
 * UC-TRUST-002 / 004 / PROV-003 — what the server projection adds to the shared
 * chain shape: the canonical proof status per time layer, the trust-event
 * sub-chain verdict and the validated capture-manifest facts. Optional: an
 * older server sends none of them.
 */
type ProvenanceChainView = ProvenanceChain & {
  time: {
    rfc3161: ProvenanceChain["time"]["rfc3161"] & { status?: string };
    /**
     * `status` is THE OtsState the server resolved, `verification` its
     * verification key and `statusLabel` its label. `chain` (the bounded
     * Bitcoin main-chain check) is read when a server sends it; without it a
     * CHAIN_* key is not believed.
     */
    ots: ProvenanceChain["time"]["ots"] & {
      status?: string;
      verification?: string;
      statusLabel?: string;
      chain?: unknown;
    };
  };
  trustEventChain?: { valid: boolean | null; checked: number; unverifiableLegacy: number };
  captureManifestFacts?: CaptureManifestFacts | null;
};

/** Only VALIDATED is an applied timestamp; anything else says what it is. */
export function rfc3161LayerText(chain: ProvenanceChainView, fmt: (iso: string) => string): string {
  const status = parseTsaProofStatus(chain.time.rfc3161.status);
  const at = chain.time.rfc3161.appliedAtUtc ? ` · ${fmt(chain.time.rfc3161.appliedAtUtc)}` : "";
  if (status === null) return chain.time.rfc3161.applied ? `Recorded${at}` : "Not applied";
  if (status === "VALIDATED") return `${TSA_PROOF_STATUS_LABELS.VALIDATED}${at}`;
  // AUD-17 (2026-10-20): an unvalidated token's own time is its claim, and says so.
  if (status === "RECORDED_NOT_VALIDATED") {
    const claimed = chain.time.rfc3161.appliedAtUtc
      ? ` · token time ${fmt(chain.time.rfc3161.appliedAtUtc)} (${TSA_UNVALIDATED_CLAIM_QUALIFIER})`
      : "";
    return `${TSA_PROOF_STATUS_LABELS.RECORDED_NOT_VALIDATED}${claimed}`;
  }
  return TSA_PROOF_STATUS_LABELS[status];
}

/**
 * Bitcoin anchoring (2026-10-15): the server's state and verification key,
 * read through readOtsAnchoringView — a missing or unknown state reads as
 * Unavailable, and a CHAIN_* key is believed only with a coherent chain fact.
 * A state other than ANCHORED is its one word. ANCHORED states its label, the
 * secondary status of an unchecked attestation ("Not independently checked
 * against Bitcoin"), its one sentence (with the block height) and when PROOVRA
 * recorded the attestation (never a block time). Only CHAIN_VERIFIED carries ✓.
 */
export function otsLayerText(chain: ProvenanceChainView, fmt?: (iso: string) => string): string {
  const ots = chain.time.ots;
  const view = readOtsAnchoringView({
    state: ots.status,
    verification: ots.verification,
    bitcoinBlockHeight: ots.bitcoinBlockHeight,
    anchoredAtUtc: ots.appliedAtUtc,
    chain: ots.chain,
  });
  if (view.state !== "ANCHORED") return view.status;
  const parts = [view.tone === "success" ? `✓ ${view.label}` : view.label];
  if (view.secondaryStatus) parts.push(view.secondaryStatus);
  parts.push(view.sentence.replace(/\.$/, ""));
  if (view.anchoredAtUtc && fmt) parts.push(`attestation recorded by PROOVRA ${fmt(view.anchoredAtUtc)}`);
  return parts.join(" · ");
}

import { apiFetch } from "../../../../../lib/api";
import { formatUserDateTime } from "../../../../../lib/date";
import { toSafeUserError } from "../../../../../lib/feedback/toSafeUserError";
import {
  useActiveSpace,
  useActiveWorkspaceId,
  useTenantGuard,
} from "../../../../../lib/platform-context";

/**
 * B2A-F-06 (Free-user audit 0ea0) — what a PERSONAL workspace is told. The
 * provenance route refuses every Personal workspace (capture-trust.routes.ts:
 * provenance is recorded for organisation capture ingest), and the old 403
 * copy told a Free user to "switch to the organisation that holds this
 * evidence" — one they do not have. A Personal workspace is now told the rule
 * without a request; any other refusal gets neutral copy that sends nobody
 * looking for an organisation.
 */
export const PROVENANCE_PERSONAL_WORKSPACE_COPY =
  "Provenance records are kept for organisation workspaces. They are not recorded for captures in a personal workspace; this record's integrity, signature and timestamps are shown above.";
export const PROVENANCE_UNAVAILABLE_COPY =
  "A provenance record is not available for this evidence in the workspace you are in.";
import { capturedPageAddress } from "../../../../../lib/evidence/captured-page-url";
import { KeyValueGrid, SectionHeading } from "./_lib";

type LoadState =
  | { kind: "loading" }
  | { kind: "denied"; message: string }
  | { kind: "error"; message: string }
  | { kind: "ready"; chain: ProvenanceChainView };

/** Bounded, plain-language copy for the standing limitation codes. */
const LIMITATION_COPY: Record<string, string> = {
  PROVENANCE_DOES_NOT_PROVE_CONTENT_TRUTH:
    "A provenance record shows how a file reached PROOVRA. It does not establish whether what the file shows is true.",
  PROVENANCE_DOES_NOT_PROVE_LEGAL_ADMISSIBILITY:
    "A provenance record is not a ruling on admissibility. That decision belongs to the court or tribunal.",
  PROVENANCE_CLASS_C_HAS_NO_CAPTURE_SIDE_INTEGRITY:
    "Imported files carry no capture-device evidence, because PROOVRA was not present when they were recorded.",
  ATTESTATION_REVOCATION_IS_RETROACTIVE:
    "If a capture device is later found to be compromised, earlier device checks for that device stop being reliable.",
  "OFFLINE_CAPTURES_ARE_TIME-BOUNDED_BY_LOCAL_CLOCK":
    "Captures taken offline are timed by the device's own clock until PROOVRA can apply an independent timestamp.",
};

export function EvidenceProvenanceChainSection({
  evidenceId,
}: {
  evidenceId: string;
}) {
  const expansionCopy = useExpansionCopy();
  const workspaceId = useActiveWorkspaceId();
  const personalWorkspace = useActiveSpace()?.type === "PERSONAL";
  const { stamp, isStale } = useTenantGuard();
  const [state, setState] = useState<LoadState>({ kind: "loading" });

  const load = useCallback(async () => {
    const captured = stamp();
    if (personalWorkspace) {
      setState({ kind: "denied", message: PROVENANCE_PERSONAL_WORKSPACE_COPY });
      return;
    }
    setState({ kind: "loading" });
    try {
      const res = await apiFetch(
        `/v1/provenance/${encodeURIComponent(evidenceId)}`,
        { method: "GET" },
      );
      // §10.3 — a workspace switch mid-flight makes this another
      // tenant's projection. Drop it.
      if (isStale(captured)) return;
      const chain = res?.chain as ProvenanceChainView | undefined;
      if (!chain || chain.evidenceId !== evidenceId) {
        // Never render a projection that is not for THIS record.
        setState({
          kind: "denied",
          message:
            "A provenance record is not available for this evidence in the workspace you are in.",
        });
        return;
      }
      setState({ kind: "ready", chain });
    } catch (err) {
      if (isStale(captured)) return;
      const status = (err as { statusCode?: number })?.statusCode;
      if (status === 403 || status === 404) {
        setState({
          kind: "denied",
          message:
            // Not "switch organisation": a 403 here is also an ended
            // membership or a missing permission, which no switch fixes.
            PROVENANCE_UNAVAILABLE_COPY,
        });
        return;
      }
      setState({
        kind: "error",
        message: toSafeUserError(err, {
          message: "We couldn't load the provenance record.",
        }).message,
      });
    }
  }, [evidenceId, isStale, stamp, personalWorkspace]);

  // Re-run on workspace change so the section never shows a stale
  // workspace's projection.
  useEffect(() => {
    void load();
  }, [load, workspaceId]);

  return (
    <section data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      className="evidence-detail-section"
      data-evidence-provenance-section
      data-evidence-provenance-state={state.kind}
    >
      <div className="evidence-detail-section-header">
        <SectionHeading
          kicker={expansionCopy.locale === "de" ? "Herkunft" : "Provenance"}
          title={expansionCopy.text("How this record reached PROOVRA")}
          icon={ShieldCheck}
        />
      </div>

      {expansionCopy.text(state.kind === "loading" ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-evidence-provenance-loading className="evidence-detail-muted">{expansionCopy.text("Loading the provenance record…")}</p>
      ) : null)}

      {expansionCopy.text(state.kind === "denied" ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-evidence-provenance-denied className="evidence-detail-muted">
          {expansionCopy.text(state.message)}
        </p>
      ) : null)}

      {expansionCopy.text(state.kind === "error" ? (
        <div data-evidence-provenance-error className="evidence-detail-muted">
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-muted">{expansionCopy.text(state.message)}</p>
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            type="button"
            data-evidence-provenance-retry
            onClick={() => void load()}
            className="app-secondary-action"
          >{expansionCopy.text("Try again")}</button>
        </div>
      ) : null)}

      {expansionCopy.text(state.kind === "ready" ? (
        <ProvenanceChainBody chain={state.chain} />
      ) : null)}
    </section>
  );
}

/**
 * UC-PROV-003 / AUD-017 — the capture-client facts rows, labelled as reported
 * by the client; completeness and delivered/recorded segments come from THE
 * shared formatter. Exported for focused tests. Pure.
 */
export function captureManifestItems(
  facts: CaptureManifestFacts | null,
  fmt: (iso: string) => string,
): Array<{ label: string; value: string }> {
  const manifestItems: Array<{ label: string; value: string }> = [];
  if (!facts) return manifestItems;
  // B4-F-102 — never the fragment or a credential parameter (older records hold the raw address).
  const capturedPage = capturedPageAddress(facts.web?.sourceUrlPrivate);
  if (capturedPage) manifestItems.push({ label: "Captured page (reported by the capture client)", value: capturedPage });
  if (facts.web?.titlePrivate) manifestItems.push({ label: "Page title (reported)", value: facts.web.titlePrivate });
  if (facts.clientCaptureWindow?.startedAtUtc) {
    manifestItems.push({
      label: "Capture window (reported by the capture client)",
      value: `${fmt(facts.clientCaptureWindow.startedAtUtc)}${
        facts.clientCaptureWindow.endedAtUtc ? ` – ${fmt(facts.clientCaptureWindow.endedAtUtc)}` : ""
      }`,
    });
  }
  const client = [facts.client?.browserName, facts.client?.browserVersion].filter(Boolean).join(" ");
  if (client) manifestItems.push({ label: "Browser (reported)", value: client });
  if (facts.client?.appVersion) manifestItems.push({ label: "Capture app version (reported)", value: facts.client.appVersion });
  // AUD-017 — completeness and delivered/recorded segments, in THE shared wording.
  manifestItems.push(...captureCompletenessRows(facts));
  if (facts.web?.pageMutatedDuringCapture) {
    manifestItems.push({ label: "Page changed during capture", value: "Yes — the page was still changing while it was captured" });
  }
  if (facts.limitations.length > 0) {
    manifestItems.push({ label: "Limitations detected", value: facts.limitations.map((l) => humaniseEnum(String(l))).join(", ") });
  }
  return manifestItems;
}

function ProvenanceChainBody({ chain }: { chain: ProvenanceChainView }) {
  const expansionCopy = useExpansionCopy();
  // UC-0: acquisition truth is the canonical acquisition authority, and the
  // public Class A/B/C "capture record" copy was retired (D2) — it claimed a
  // "verified device check" that the fail-closed attestation can never support.
  const captureItems: Array<{ label: string; value: string }> = [
    {
      label: "How it was acquired",
      value: chain.acquisition.label,
    },
    {
      label: "Device signature at source",
      value: chain.capture.deviceSignatureNote,
    },
  ];
  if (chain.acquisition.recordedBy === "BACKFILL_INTAKE_SESSION_LINK") {
    captureItems.push({
      label: "Acquisition recorded",
      value: "Recorded later from this record's secure intake session.",
    });
  }
  if (chain.capture.attestationVerdict !== "NOT_ATTEMPTED") {
    captureItems.push({
      label: "Device check",
      value: `${humaniseEnum(chain.capture.attestationVerdict)} (${humaniseEnum(
        chain.capture.attestationProvider,
      )})`,
    });
  }
  if (chain.capture.signedAtUtc) {
    captureItems.push({
      label: "Signed on device",
      value: formatUserDateTime(chain.capture.signedAtUtc),
    });
  }

  const preservationItems: Array<{ label: string; value: string }> = [
    {
      label: "PROOVRA countersignature",
      value: chain.server.countersigned
        ? `Applied${
            chain.server.countersignedAtUtc
              ? ` · ${formatUserDateTime(chain.server.countersignedAtUtc)}`
              : ""
          }`
        : "Not applied",
    },
    {
      label: "Independent timestamp",
      value: rfc3161LayerText(chain, formatUserDateTime),
    },
    {
      label: "Bitcoin anchoring",
      value: otsLayerText(chain, formatUserDateTime),
    },
  ];
  if (chain.trustEventChain && chain.trustEventChain.valid !== null) {
    preservationItems.push({
      label: "Capture event chain",
      value: chain.trustEventChain.valid
        ? `Verified (${chain.trustEventChain.checked} events${
            chain.trustEventChain.unverifiableLegacy > 0
              ? `; ${chain.trustEventChain.unverifiableLegacy} older events cannot be recomputed`
              : ""
          })`
        : "Broken — an event was changed, removed or reordered",
    });
  }
  // UC-PROV-003 — what the capture client reported about the capture, and
  // validated at seal. Labelled as client-reported, never as proven.
  const facts = chain.captureManifestFacts ?? null;
  const manifestItems = captureManifestItems(facts, formatUserDateTime);

  return (
    <div data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} data-evidence-provenance-body>
      <KeyValueGrid items={captureItems} />

      {expansionCopy.text(manifestItems.length > 0 ? (
        <div className="evd-block" data-evidence-provenance-manifest>
          <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-kicker">{expansionCopy.text("Capture details reported by the capture client")}</strong>
          {expansionCopy.text(facts && !facts.reportedComplete ? (
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-muted" data-evidence-provenance-partial>{expansionCopy.text("The capture client reported this capture as not complete. Review the limitations below.")}</p>
          ) : null)}
          <KeyValueGrid items={manifestItems} />
          {expansionCopy.text(facts && captureCompletenessNote(facts) ? (
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-muted evd-block--tight" data-evidence-provenance-completeness-note>
              {expansionCopy.text(captureCompletenessNote(facts))}
            </p>
          ) : null)}
        </div>
      ) : null)}

      <div className="evd-block">
        <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-kicker">{expansionCopy.text("Preservation steps recorded")}</strong>
        <KeyValueGrid items={preservationItems} />
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-muted evd-block--tight">{expansionCopy.text("These steps are the same events listed on the Custody tab — open Custody for the full timeline, including who performed each step.")}</p>
      </div>

      {expansionCopy.text(chain.derivations.length > 0 ? (
        <div className="evd-block" data-evidence-provenance-derivations>
          <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-kicker">{expansionCopy.text("Files derived from this one")}</strong>
          <ul className="evd-list">
            {expansionCopy.text(chain.derivations.map((d) => (
              <li key={`${d.derivedEvidenceId}:${d.derivedAtUtc}`}>
                <Link2 size={12} aria-hidden className="evd-inline-icon" />
                <code>{expansionCopy.text(d.derivedEvidenceId.slice(0, 8))}{expansionCopy.text("…")}</code>{expansionCopy.text(" ·")}{expansionCopy.text(" ")}
                {expansionCopy.text(d.transformLabel || "derived copy")}{expansionCopy.text(" ·")}{expansionCopy.text(" ")}
                {formatUserDateTime(d.derivedAtUtc)}
              </li>
            )))}
          </ul>
        </div>
      ) : null)}

      <div className="evd-block">
        <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-kicker">{expansionCopy.text("What this does not tell you")}</strong>
        <ul className="evd-list" data-evidence-provenance-limitations>
          {expansionCopy.text(chain.limitations.map((code) => (
            <li key={code}>{expansionCopy.text(LIMITATION_COPY[code] ?? humaniseEnum(code))}</li>
          )))}
        </ul>
      </div>
    </div>
  );
}

function humaniseEnum(value: string): string {
  const spaced = value.replace(/_/g, " ").toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}
