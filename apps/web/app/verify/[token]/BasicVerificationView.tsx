"use client";
import { useIntakeVerifyCopy as useExpansionCopy } from "../../../lib/intake-verify-copy/use-intake-verify-copy";

/**
 * BASIC PUBLIC VERIFICATION (Decision B, 2026-09-29).
 *
 * Rendered when the server answers `tier: "BASIC"` — the owner's subscription
 * does not currently include the rich view, or never did. It states exactly
 * what the checks established and nothing more: no title, file name, case,
 * person, preview or download. Every component reads one vocabulary
 * (verified / pending / failed / not issued / not checked), and a report or
 * package is described as issued or not issued — never as verified when it
 * does not exist.
 */
import {
  OTS_ANCHORING_COPY,
  readOtsAnchoringView,
  storedBytesVerificationRow,
  TSA_VALIDATED_QUALIFICATION_STATEMENT,
  VERIFICATION_STATUS_LABELS,
  type BasicVerification,
  type ComponentVerificationState,
  type VerificationMatrix,
  type VerificationStatus, objectLockModeLabel } from "@proovra/shared";

import { Row, fmt } from "../_shared/verify-ui";
import { otsMatrixRowPresentation } from "./VerifyMatrixPanels";

/**
 * ET-PKG-02: a seal key found only inside a package vouches for nothing, so the
 * sentence names what PROOVRA recorded for the package it issued — or says that
 * nothing was recorded. Older API payloads lack the fields (undefined).
 */
function packageCheck(p: {
  sealed: boolean;
  packageSha256?: string | null;
  sealKeyFingerprint?: string | null;
}, copy: ReturnType<typeof useExpansionCopy>): string {
  const digest = p.packageSha256
    ? ` ${copy.text(`The package file PROOVRA issued has SHA-256 ${p.packageSha256}.`)}`
    : "";
  if (!p.sealed) return digest;
  return p.sealKeyFingerprint
    ? copy.text(`${digest} It is sealed: every file, including the report, is bound by one signature, made by the key whose fingerprint is ${p.sealKeyFingerprint} — compare it with signingKeyFingerprint in the package's package-seal.sig.`)
    : copy.text(`${digest} It is sealed by a key carried inside the package; PROOVRA did not record that key for this package, so the seal alone does not show the package came from PROOVRA.`);
}

/** The row tone for a matrix status; the badge always states the status word. */
const MATRIX_ROW_STATE: Record<VerificationStatus, ComponentVerificationState> = {
  VERIFIED: "verified",
  FAILED: "failed",
  NOT_CHECKED: "not_checked",
  NOT_APPLICABLE: "not_issued",
  UNAVAILABLE: "not_issued",
};

/**
 * THE verification matrix (2026-10-08): the bounded summary, one row per
 * signal with its one status word, and the fixed limitation. Rendered only
 * when the API sent a matrix (an API deployed before it did not).
 */
export function VerificationMatrixSection({ matrix }: { matrix: VerificationMatrix }) {
  const expansionCopy = useExpansionCopy();
  const limitation = matrix.limitation.trim();
  const summary = matrix.summary.trim();
  const sentence = limitation && summary.endsWith(limitation) ? summary.slice(0, summary.length - limitation.length).trim() : summary;
  return (
    <section data-intake-verify-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      aria-labelledby="verify-matrix"
      data-testid="verify-matrix"
      style={{ marginBottom: 16, background: "#fff", borderRadius: 16, padding: "8px 20px 16px", border: "1px solid rgba(15,23,42,0.08)" }}
    >
      <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} id="verify-matrix" style={{ fontSize: 17, margin: "14px 0 4px" }}>{expansionCopy.text("Verification matrix")}</h2>
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-testid="verify-matrix-summary" style={{ margin: "6px 0 10px", fontWeight: 600, color: "#0f172a" }}>
        {expansionCopy.text(sentence)}
      </p>
      {matrix.rows.map((row) => {
        const ots = otsMatrixRowPresentation(row, expansionCopy.locale === "de" ? "de" : "en");
        return (
          <Row
            key={row.key}
            testId={`verify-matrix-row-${row.key}`}
            label={expansionCopy.text(row.label)}
            state={MATRIX_ROW_STATE[row.status]}
            badge={ots ? ots.badge : expansionCopy.text(row.statusLabel ?? VERIFICATION_STATUS_LABELS[row.status])}
            tone={ots?.tone}
            detail={expansionCopy.text(row.statement)}
          />
        );
      })}
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-testid="verify-matrix-limitation" style={{ fontSize: 13, color: "#64748b", margin: "12px 0 0" }}>
        {expansionCopy.text(matrix.limitation)}
      </p>
    </section>
  );
}

/**
 * ET-SM-07 — the stored-file recheck as a standalone notice (the rich view
 * shows it above its verdicts). Same row, same words, as the basic view.
 */
export function StoredBytesNotice({ integrity }: { integrity: NonNullable<BasicVerification["storedBytes"]> }) { const expansionCopy = useExpansionCopy();
  return (
    <div
      data-verify-stored-bytes={integrity.state}
      style={{
        background: "#fff",
        borderRadius: 16,
        padding: "0 20px",
        marginBottom: 16,
        border: "1px solid rgba(15,23,42,0.08)",
      }}
    >
      <Row {...storedBytesDisplayProps(storedBytesVerificationRow(integrity), expansionCopy)} />
    </div>
  );
}

/** What the Verify answer says about the link that was used (ET-PKG-07). */
export type VerifyLinkInfo = { kind: "SHARE_TOKEN" | "LEGACY_RECORD_ID" | "CANONICAL"; expiresAtUtc: string | null };

/**
 * CANONICAL VERIFICATION (owner decision 2026-10-14) — the verification-safe
 * facts the canonical page adds: the permanent reference, the signing key
 * reference, the preservation state and the page's stated limitations.
 */
export type CanonicalVerificationFacts = {
  reference: string | null;
  status: "AVAILABLE";
  issuedAtUtc: string | null;
  signature: { keyId: string | null; keyVersion: number | null; keyFingerprintSha256: string | null };
  preservation: { objectLockMode: string | null; retainUntilUtc: string | null };
  lastUpdatedAtUtc: string | null;
  limitations: string[];
  /** When this page was checked (the API's request time). */
  checkedAtUtc?: string | null;
  /** The disclosure decision the API applied (2026-10-18: the record's disclosure policy). */
  disclosure?: {
    mode?: "VERIFICATION_ONLY" | "CONTENT_PREVIEW" | null;
    recordedLocation?: boolean | null;
    source?: string | null;
    originalDownload?: boolean | null;
    withheldStatement?: string | null;
  } | null;
};

/** A canonical reference the page cannot show as an active record — said truthfully. */
export type CanonicalVerificationState =
  | "PURGED"
  | "WITHDRAWN"
  | "TEMPORARILY_UNAVAILABLE"
  | "RETAINED"
  | "NOT_SEALED"
  | "LEGACY_LINK_RETIRED";

export const CANONICAL_STATE_COPY: Record<CanonicalVerificationState, { title: string; body: string }> = {
  PURGED: {
    title: "Record permanently deleted",
    body: "This record was permanently deleted after its retention ended. This page remains as a minimal record that it existed; the evidence and its artifacts are no longer held, so they cannot be verified here.",
  },
  WITHDRAWN: {
    title: "Verification page withdrawn",
    body: "This verification page was withdrawn following a legal, privacy or security action. Its reference is preserved and will never point to another record.",
  },
  TEMPORARILY_UNAVAILABLE: {
    title: "Temporarily unavailable",
    body: "This verification page is temporarily unavailable. Try again later.",
  },
  RETAINED: {
    title: "Record retained",
    body: "The record's owner has removed it from active use. It remains preserved under its retention protection and is no longer shown as an active record.",
  },
  NOT_SEALED: {
    title: "Record not sealed",
    body: "This record has no recorded seal (content digest and signature), so there is nothing PROOVRA can verify on this page yet.",
  },
  LEGACY_LINK_RETIRED: {
    title: "This link format has been retired",
    body: "Use the verification reference (pvr_…) or the QR code printed in the current report, or ask the record's owner for its verification link.",
  },
};

/**
 * THE mapping from the API's canonical-state body / error code to the state
 * this view states (the record page and the package page read it alike; F-19
 * closure / R-1: the package page treated a RETAINED 200 body as a package
 * record and crashed).
 */
export function canonicalVerificationStateFromCode(code: unknown): Exclude<CanonicalVerificationState, "LEGACY_LINK_RETIRED"> | null {
  switch (code) {
    case "VERIFICATION_RECORD_PURGED":
      return "PURGED";
    case "VERIFICATION_RECORD_WITHDRAWN":
      return "WITHDRAWN";
    case "VERIFICATION_RECORD_TEMPORARILY_UNAVAILABLE":
      return "TEMPORARILY_UNAVAILABLE";
    case "VERIFICATION_RECORD_RETAINED":
      return "RETAINED";
    case "VERIFICATION_RECORD_NOT_SEALED":
      return "NOT_SEALED";
    default:
      return null;
  }
}

export function CanonicalVerificationStateView({ state }: { state: CanonicalVerificationState }) {
  const expansionCopy = useExpansionCopy();
  const copy = CANONICAL_STATE_COPY[state];
  return (
    <main data-intake-verify-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      className="page verify-enterprise-font"
      style={{ maxWidth: 760, margin: "0 auto", padding: "32px 16px 64px" }}
      data-verify-canonical-state={state}
    >
      <h1 style={{ fontSize: 26, lineHeight: 1.25, margin: "0 0 8px", overflowWrap: "anywhere" }}>{expansionCopy.text(copy.title)}</h1>
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ color: "#475569", margin: "0 0 20px" }}>{expansionCopy.text(copy.body)}</p>
    </main>
  );
}

function CanonicalFactsSection({ canonical }: { canonical: CanonicalVerificationFacts }) {
  const expansionCopy = useExpansionCopy();
  return (
    <section data-intake-verify-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      aria-labelledby="verify-canonical"
      data-verify-canonical
      style={{ marginTop: 16, background: "#fff", borderRadius: 16, padding: "8px 20px 16px", border: "1px solid rgba(15,23,42,0.08)" }}
    >
      <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} id="verify-canonical" style={{ fontSize: 17, margin: "14px 0 4px" }}>{expansionCopy.text("Verification reference")}</h2>
      <div style={{ fontSize: 14, color: "#334155", overflowWrap: "anywhere" }}>
        {expansionCopy.text(canonical.reference ? (
          <div>{expansionCopy.text("Reference: ")}<code data-verify-canonical-reference>{canonical.reference}</code>
          </div>
        ) : null)}
        {expansionCopy.text(canonical.issuedAtUtc ? <div>{expansionCopy.text("Issued: ")}{fmt(canonical.issuedAtUtc)}</div> : null)}
        {expansionCopy.text(canonical.lastUpdatedAtUtc ? <div>{expansionCopy.text("Latest report issued: ")}{fmt(canonical.lastUpdatedAtUtc)}</div> : null)}
        {expansionCopy.text(canonical.signature.keyId ? (
          <div>{expansionCopy.text("Record signing key: ")}<code>{canonical.signature.keyId}</code>
            {expansionCopy.text(canonical.signature.keyVersion != null ? " (version " + canonical.signature.keyVersion + ")" : "")}
          </div>
        ) : null)}
        {expansionCopy.text(canonical.signature.keyFingerprintSha256 ? (
          <div>{expansionCopy.text("Signing key fingerprint (SHA-256): ")}<code>{canonical.signature.keyFingerprintSha256}</code>
          </div>
        ) : null)}
        <div data-verify-canonical-preservation>{expansionCopy.text("Storage protection:")}{expansionCopy.text(" ")}
          {expansionCopy.text(canonical.preservation.objectLockMode
            ? `${objectLockModeLabel(canonical.preservation.objectLockMode) ?? "Object Lock retention"}${canonical.preservation.retainUntilUtc ? ` until ${fmt(canonical.preservation.retainUntilUtc)}` : ""}`
            : "Not recorded for this record")}
        </div>
      </div>
      <ul style={{ margin: "12px 0 0", paddingLeft: 18, fontSize: 13, color: "#475569" }} data-verify-canonical-limitations>
        {expansionCopy.text(canonical.limitations.map((l) => (
          <li key={l}>{expansionCopy.text(l)}</li>
        )))}
      </ul>
    </section>
  );
}

/**
 * ET-PKG-07 — a LEGACY record-id link says when it stops working, so whoever
 * holds it can ask the owner for a share link before it does. A share link
 * that expires says when, too. Nothing is shown for a link with no end date.
 */
export function VerifyLinkNotice({ link }: { link: VerifyLinkInfo | null | undefined }) {
  const expansionCopy = useExpansionCopy();
  if (!link || !link.expiresAtUtc) return null;
  const until = fmt(link.expiresAtUtc);
  return (
    <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-intake-verify-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      data-verify-link-kind={link.kind}
      style={{
        margin: "0 0 16px",
        padding: "10px 14px",
        borderRadius: 12,
        fontSize: 14,
        color: "#7C4A0C",
        background: "#FFF6E5",
        border: "1px solid rgba(168, 102, 18, 0.24)",
      }}
    >
      {expansionCopy.text(link.kind === "LEGACY_RECORD_ID"
        ? `This is an older link that uses the record's ID. It stops working on ${until}. Use the record's verification reference on this page, or ask its owner for a new link, before then.`
        : `This verification link stops working on ${until}.`)}
    </p>
  );
}

export default function BasicVerificationView({
  data,
  link,
  matrix,
  canonical,
}: {
  data: BasicVerification;
  link?: VerifyLinkInfo | null;
  /** THE verification matrix from the API; null/absent from an older API. */
  matrix?: VerificationMatrix | null;
  /** The canonical page's extra verification-safe facts, when opened by reference. */
  canonical?: CanonicalVerificationFacts | null;
}) {
  const expansionCopy = useExpansionCopy();
  const packageSealCheck = matrix?.rows.find((r) => r.key === "package_signature")?.status ?? null;
  const o = data.original;
  const originalDetail =
    o.state === "verified"
      ? // ET-PKG-06 — name what was checked: PROOVRA's records, not the stored bytes.
        "PROOVRA's signed fingerprint matches the digest recorded at finalization, the signature over it is valid, and the recorded custody chain is intact. These checks are made over PROOVRA's records; the stored original is not re-read on this page — see the stored file recheck below, and compare the SHA-256 with your own copy."
      : o.state === "failed"
        ? data.storedBytes && (data.storedBytes.checkStatus === "MISMATCH" || data.storedBytes.state === "failed")
          ? "The stored original does not match the digest in the signed fingerprint, or it is no longer available at its recorded version. Do not rely on this record until it has been investigated."
          : o.checks.digestColumnsMatchSignedFingerprint === false
            ? "The digest recorded for the file does not match the digest in the signed fingerprint."
            : "At least one integrity check did not pass."
        : "The integrity checks could not all be performed.";
  // (2026-09-29) Each "not checked" names the check that was not performed.
  const tsaDetail =
    data.timestamp.state === "verified"
      ? `A trusted timestamp was issued (${fmt(data.timestamp.tokenTimeUtc)}). PROOVRA validated the authority's signature and certificate chain when it was issued, and the token certifies the recorded digest. ${expansionCopy.text(TSA_VALIDATED_QUALIFICATION_STATEMENT)}`
      : data.timestamp.state === "not_checked" && data.timestamp.basis === "TOKEN_OBTAINED_NOT_VALIDATED"
        ? "A timestamp token was obtained, but it could not be validated because no timestamp trust anchor was available. It is not presented as a trusted timestamp."
      : data.timestamp.state === "not_checked" && data.timestamp.basis === "TOKEN_RECORDED_NOT_VALIDATED"
        ? `A timestamp token was recorded (${fmt(data.timestamp.tokenTimeUtc)}) before PROOVRA validated timestamp tokens, and it has not been validated since. It is not presented as a trusted timestamp.`
        : data.timestamp.state === "not_checked"
      ? data.timestamp.basis === "TOKEN_RECORDED_IMPRINT_NOT_COMPARED"
        ? `A timestamp token was issued (${fmt(data.timestamp.tokenTimeUtc)}). Its imprint was not stored with this record, so it could not be compared here — this is not a mismatch. The authority's signature on the token is not validated by this page.`
        : `A timestamp token was issued (${fmt(data.timestamp.tokenTimeUtc)}) and its imprint matches the recorded digest. The authority's signature on the token is not validated by this page.`
      : data.timestamp.state === "failed"
        ? "The trusted timestamp did not validate: either none was obtained when this record was finalized, or its imprint does not match the recorded digest. A timestamp cannot be issued later for that moment."
        : data.timestamp.state === "pending"
          ? "The timestamp has not been completed yet."
          : "No trusted timestamp was issued for this record.";
  // (2026-10-13) Bitcoin anchoring: the server's state (`otsState`), read —
  // never derived — and stated in the one vocabulary with one sentence.
  // The verification key is the server's (`otsVerification`); a CHAIN_* key is
  // believed only with its coherent chain fact. Only CHAIN_VERIFIED is green.
  const ots = readOtsAnchoringView({
    ...data.anchoring,
    state: data.anchoring.otsState,
    verification: data.anchoring.otsVerification,
  }, expansionCopy.locale === "de" ? "de" : "en");
  const otsFacts = (expansionCopy.locale === "de" ? OTS_ANCHORING_COPY.de : OTS_ANCHORING_COPY.en).facts;
  const otsDetail = (
    <>
      {expansionCopy.text(ots.secondaryStatus ? (
        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-verify-ots-secondary style={{ display: "block", fontWeight: 600 }}>
          {expansionCopy.text(ots.secondaryStatus)}
        </span>
      ) : null)}
      {expansionCopy.text(ots.sentence)}
      {expansionCopy.text(ots.failureLabel ? <> {expansionCopy.text(ots.failureLabel)}</> : null)}
      {expansionCopy.text(ots.state === "ANCHORED" && ots.bitcoinBlockHeight != null ? (
        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-verify-ots-fact="block-height" style={{ display: "block" }}>
          {otsFacts.blockHeight}{expansionCopy.text(": ")}{ots.bitcoinBlockHeight}
        </span>
      ) : null)}
      {expansionCopy.text(ots.bitcoinTxid ? (
        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-verify-ots-fact="txid" style={{ display: "block" }}>
          {otsFacts.txid}{expansionCopy.text(": ")}<code>{ots.bitcoinTxid}</code>
        </span>
      ) : null)}
      {expansionCopy.text(ots.anchoredAtUtc ? (
        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-verify-ots-fact="anchored-at" style={{ display: "block" }}>
          {otsFacts.anchoredAt}{expansionCopy.text(": ")}{fmt(ots.anchoredAtUtc)}
        </span>
      ) : null)}
      {ots.chain?.blockHash ? (
        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-verify-ots-fact="block-hash" style={{ display: "block" }}>
          {otsFacts.blockHash}{expansionCopy.text(": ")}<code>{ots.chain.blockHash}</code>
        </span>
      ) : null}
      {expansionCopy.text(ots.chain?.confirmations != null ? (
        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-verify-ots-fact="confirmations" style={{ display: "block" }}>
          {otsFacts.confirmations}{expansionCopy.text(": ")}{ots.chain.confirmations}
          {expansionCopy.text(ots.chain.minConfirmations != null ? ` (minimum ${ots.chain.minConfirmations})` : "")}
        </span>
      ) : null)}
      {expansionCopy.text(ots.chain?.checkedAtUtc ? (
        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-verify-ots-fact="checked-at" style={{ display: "block" }}>
          {otsFacts.checkedAt}{expansionCopy.text(": ")}{fmt(ots.chain.checkedAtUtc)}
        </span>
      ) : null)}
    </>
  );

  return (
    <main data-intake-verify-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      className="page verify-enterprise-font"
      style={{ maxWidth: 760, margin: "0 auto", padding: "32px 16px 64px" }}
      data-verify-tier="basic"
    >
      <h1 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ fontSize: 26, lineHeight: 1.25, margin: "0 0 8px", overflowWrap: "anywhere" }}>{expansionCopy.text("Evidence verification")}</h1>
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ color: "#475569", margin: "0 0 20px" }}>{expansionCopy.text("This page shows what the verification checks establish about the original evidence. It does not show the evidence itself or any document about it.")}</p>

      <VerifyLinkNotice link={link} />

      {expansionCopy.text(matrix ? <VerificationMatrixSection matrix={matrix} /> : null)}

      {expansionCopy.text(canonical ? <CanonicalFactsSection canonical={canonical} /> : null)}

      <section aria-labelledby="verify-original" style={{ background: "#fff", borderRadius: 16, padding: "8px 20px 16px", border: "1px solid rgba(15,23,42,0.08)" }}>
        <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} id="verify-original" style={{ fontSize: 17, margin: "14px 0 4px" }}>{expansionCopy.text("Original evidence")}</h2>
        {/* UC-TRUST-005 — the headline incorporates the stored bytes. */}
        {expansionCopy.text(data.verdict ? (
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-verify-verdict={data.verdict.state} style={{ margin: "6px 0 10px", fontWeight: 600, color: data.verdict.state === "failed" ? "#b91c1c" : "#0f172a" }}>
            {expansionCopy.text(data.verdict.label)}
          </p>
        ) : null)}
        <Row label={expansionCopy.text("Integrity")} state={o.state} detail={expansionCopy.text(originalDetail)} />
        {/* ET-SM-07 — the stored file is a separate statement, with its own date. */}
        {expansionCopy.text(data.storedBytes ? (
          <div data-verify-stored-bytes={data.storedBytes.state}>
            <Row {...storedBytesDisplayProps(storedBytesVerificationRow(data.storedBytes), expansionCopy)} />
          </div>
        ) : null)}
        <Row label={expansionCopy.text("Trusted timestamp (RFC 3161)")} state={data.timestamp.state} detail={expansionCopy.text(tsaDetail)} />
        <div data-verify-ots-state={ots.state} data-verify-ots-verification={ots.verification} data-verify-ots-tone={ots.tone}>
          <Row
            label={expansionCopy.text(ots.title)}
            state={data.anchoring.state}
            detail={otsDetail}
            badge={ots.tone === "success" ? `✓ ${ots.status}` : ots.status}
            tone={ots.tone}
          />
        </div>
        <div style={{ paddingTop: 14, borderTop: "1px solid rgba(15,23,42,0.08)", fontSize: 14, color: "#334155" }}>
          {/* UC-PROV-001 — the server clock at record creation is never a device-declared capture time. */}
          <div data-verify-time="server-received">{expansionCopy.text("Server received at (PROOVRA server clock): ")}{fmt(o.serverReceivedAtUtc ?? o.capturedAtUtcDeclared)}</div>
          <div data-verify-time="capture">
            {expansionCopy.text(o.deviceDeclaredCaptureAtUtc
              ? <>{expansionCopy.text("Device-declared capture time (reported by the capture client, not proven): ")}{fmt(o.deviceDeclaredCaptureAtUtc)}</>
              : <>{expansionCopy.text("Capture time not available")}</>)}
          </div>
          <div>{expansionCopy.text("Finalized and signed (server): ")}{fmt(o.finalizedAtUtc)}</div>
          <div style={{ marginTop: 8, overflowWrap: "anywhere" }}>{expansionCopy.text("SHA-256 of the original: ")}<code>{expansionCopy.text(o.fileSha256 ?? "—")}</code>
          </div>
          <div style={{ overflowWrap: "anywhere" }}>{expansionCopy.text("Signed fingerprint hash: ")}<code>{expansionCopy.text(o.fingerprintHash ?? "—")}</code>
          </div>
        </div>
      </section>

      <section aria-labelledby="verify-issued" style={{ marginTop: 16, background: "#fff", borderRadius: 16, padding: "8px 20px 16px", border: "1px solid rgba(15,23,42,0.08)" }}>
        <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} id="verify-issued" style={{ fontSize: 17, margin: "14px 0 4px" }}>{expansionCopy.text("Issued materials")}</h2>
        <Row
          label={expansionCopy.text("Report")}
          state={data.report.issued ? "verified" : "not_issued"}
          badge={data.report.issued ? "Issued" : undefined}
          detail={
            expansionCopy.text(data.report.issued
              ? `Version ${data.report.latestVersion} issued ${fmt(data.report.issuedAtUtc)}${data.report.sha256 ? expansionCopy.text(`; its SHA-256 is ${data.report.sha256}, so a copy can be checked.`) : "."}`
              : "No report has been issued for this record.")
          }
        />
        <Row
          label={expansionCopy.text("Verification package")}
          // ONE SEAL AUTHORITY: the matrix's package_signature row. An issued
          // package whose seal PROOVRA did not check is never shown as verified.
          state={data.package.issued ? (packageSealCheck === "NOT_CHECKED" ? "not_checked" : "verified") : "not_issued"}
          badge={data.package.issued ? "Issued" : undefined}
          detail={
            expansionCopy.text(data.package.issued
              ? `Certifies report version ${data.package.certifiesReportVersion}; assembled ${fmt(data.package.assembledAtUtc)}.${packageCheck(data.package, expansionCopy)}${packageSealCheck === "NOT_CHECKED" ? ` ${expansionCopy.text("PROOVRA did not check this seal against a registered PROOVRA key; check it with the package's README.")}` : ""}`
              : data.package.latestReportLacksPackage
                ? "The latest report has no verification package yet."
                : "No verification package has been issued for this record.")
          }
        />
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ fontSize: 13, color: "#64748b", margin: "12px 0 0" }}>{expansionCopy.text("“Issued” means the document exists and its digest is recorded. This page does not check or show its contents; those are available only to people the evidence owner authorizes.")}</p>
      </section>

      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ fontSize: 12, color: "#94a3b8", marginTop: 16 }}>{expansionCopy.text("Checked ")}{fmt(data.checkedAtUtc)}</p>
    </main>
  );
}

function storedBytesDisplayProps(row: ReturnType<typeof storedBytesVerificationRow>, copy: ReturnType<typeof useExpansionCopy>): ReturnType<typeof storedBytesVerificationRow> {
  return { ...row, label: copy.text(row.label), detail: copy.text(row.detail) };
}
