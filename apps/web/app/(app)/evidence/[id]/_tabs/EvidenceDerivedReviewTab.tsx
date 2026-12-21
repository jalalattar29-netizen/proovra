/**
 * UC-4 — Derived Review tab.
 *
 * The reviewer surface for DERIVED screen intelligence: bounded keyframes → local
 * OCR → a source-linked reconstruction. It reads ONLY canonical persisted output
 * (never mock), labels everything as machine-derived review material — NOT
 * original acquisition — and gives every material block a "View Source" path back
 * to the ORIGINAL evidence (keyframe thumbnail + Open Original).
 *
 * It is deliberately NOT styled to imitate a messaging/provider UI: it is a
 * PROOVRA reviewer reconstruction. A visible label is not a verified identity and
 * a displayed timestamp is not a provider-verified time.
 *
 * Remediation (UC-DER-001/002/004/006/008/010/012):
 *   * every settled state has an action — Retry after FAILED or DISMISSED,
 *     Regenerate after COMPLETED — and each starts a NEW generation server-side;
 *   * the reconstructed text is shown only when the byte-release gate would
 *     release the material to this viewer; otherwise the tab says why;
 *   * OCR "disabled by workspace policy" and "OCR engine unavailable" are
 *     different facts and are shown as such;
 *   * a Personal record (no workspace on the record) is addressed through the
 *     active personal workspace, which the server binds or refuses;
 *   * keyframe thumbnails load with credentials (the bytes route is
 *     authenticated and cross-origin) and fail visibly;
 *   * an unproven repeat of an adjacent block is labelled, never merged.
 *
 * AUD-003 — the OCR OUTCOME is stated, not just "OCR enabled": an empty review
 * after OCR failed on every keyframe says so, and never claims the source had
 * no machine-readable content. Coverage is never shown Complete over failed,
 * empty or unread OCR.
 *
 * Presentation is class-only (evidence-detail.css / .uc4-derived-*): the route
 * forbids inline style objects and raw hex (evidence-shell-cleanup.test).
 */

"use client";
import { useEvidenceCopy as useExpansionCopy } from "../../../../../lib/evidence-copy/use-evidence-copy";

import { identifierLabel } from "@proovra/shared";
import { useMemo, useState } from "react";
import { Sparkles } from "lucide-react";

import { type EvidenceDetailCtx } from "./_lib";
import {
  derivedReviewCoverage,
  useDerivedReview,
  type DerivedReviewBlock,
  type DerivedReviewOcrOutcome,
  type DerivedReviewProjection,
} from "../../../../../lib/media-intelligence/useDerivedReview";
import { usePlatformContext } from "../../../../../lib/platform-context/PlatformContextProvider";
import { formatUserDateTime } from "../../../../../lib/date";

const PAGE_SIZE = 100;

/** Fields the API now projects beyond the hook's declared shape. */
type OcrStatus = "ENABLED" | "DISABLED_BY_POLICY" | "RUNTIME_UNAVAILABLE";
type ProjectionExtras = {
  ocrStatus?: OcrStatus;
  ocrLanguage?: string | null;
  generation?: {
    generation: number;
    toolVersions: { ffmpeg: string | null; tesseract: string | null };
    parametersSha256: string;
    supersedesGeneration: number | null;
    sourceTruncated: boolean;
  } | null;
};
type BlockExtras = { possibleDuplicateOf?: string | null };
type ReleaseState = { allowed: boolean; code?: string; message?: string | null };

/** Plain-language labels for the reconstruction's limitation codes. */
const LIMITATION_LABELS: Record<string, string> = {
  RECONSTRUCTION_POSSIBLE_GAP:
    "continuity between some keyframes could not be proven — content may be missing",
  RECONSTRUCTION_BOUNDS_REACHED: "a processing bound was reached — not every frame was reviewed",
  RECONSTRUCTION_AMBIGUOUS_OVERLAP: "some overlaps were ambiguous",
  RECONSTRUCTION_POSSIBLE_DUPLICATE:
    "some blocks may repeat an adjacent block — they are labelled, not merged",
  RECONSTRUCTION_SOURCE_TRUNCATED: "a source part was larger than the processing bound — only its beginning was read",
  RECONSTRUCTION_OCR_RUNTIME_UNAVAILABLE: "the OCR engine was unavailable on the processing server",
  RECONSTRUCTION_OCR_EXTRACTION_FAILED:
    "OCR failed on one or more keyframes — any text they showed is missing here",
  RECONSTRUCTION_OCR_LANGUAGE_UNAVAILABLE:
    "a requested OCR language model is not installed — text in that script was not recognised",
  RECONSTRUCTION_NO_OBSERVATIONS: "no text was observed, so nothing could be reconstructed",
};

/** AUD-003 — the OCR outcome in plain words (never stronger than the counts). */
const OCR_OUTCOME_LABELS: Record<DerivedReviewOcrOutcome, string> = {
  TEXT_FOUND: "text recognised",
  NO_TEXT_PRESENT: "ran, no text recognised",
  PARTIAL_FAILURE: "failed on some keyframes",
  ATTEMPTED_ALL_FAILED: "failed on every keyframe",
  NO_FRAMES_PROCESSED: "no keyframe processed",
  OCR_DISABLED: "disabled by workspace policy",
  ENGINE_UNAVAILABLE: "engine unavailable",
  LANGUAGE_UNAVAILABLE: "language model unavailable",
};

/** Why a derived review has no reconstructed text — per OCR outcome. */
function emptyReviewSentence(
  outcome: DerivedReviewOcrOutcome | null,
  ocrStatus: OcrStatus | null,
): string {
  switch (outcome) {
    case "NO_TEXT_PRESENT":
      return "No reconstructed text — OCR read every keyframe and recognised no text in them.";
    case "ATTEMPTED_ALL_FAILED":
      return "No text was reconstructed because OCR failed on every keyframe. This says nothing about whether the source contains text; regenerate to try again.";
    case "PARTIAL_FAILURE":
      return "No text was reconstructed. OCR failed on some keyframes and recognised no text in the others.";
    case "NO_FRAMES_PROCESSED":
      return "No text was reconstructed because no keyframe reached OCR.";
    case "LANGUAGE_UNAVAILABLE":
      return "No text was reconstructed because the requested OCR language models are not installed on the processing server. Keyframes were still derived.";
    case "ENGINE_UNAVAILABLE":
      return "No text was reconstructed because the OCR engine was unavailable on the processing server. Keyframes were still derived; regenerate once OCR is available.";
    case "OCR_DISABLED":
      return "OCR is disabled by this workspace's policy, so no text was reconstructed. Keyframes were still derived.";
    default:
      break;
  }
  // An older API without an outcome: never claim the source had no text.
  return ocrStatus === "RUNTIME_UNAVAILABLE"
    ? "No text was reconstructed because the OCR engine was unavailable on the processing server. Keyframes were still derived; regenerate once OCR is available."
    : ocrStatus === "DISABLED_BY_POLICY"
      ? "OCR is disabled by this workspace's policy, so no text was reconstructed. Keyframes were still derived."
      : "No text was reconstructed. Keyframes were still derived.";
}

function ocrStatusOf(projection: (DerivedReviewProjection & ProjectionExtras) | null): OcrStatus | null {
  if (!projection) return null;
  if (projection.ocrStatus) return projection.ocrStatus;
  return projection.ocrEnabled ? "ENABLED" : null;
}

function ocrLabel(status: OcrStatus | null): string {
  switch (status) {
    case "ENABLED":
      return "enabled";
    case "DISABLED_BY_POLICY":
      return "disabled by workspace policy";
    case "RUNTIME_UNAVAILABLE":
      return "engine unavailable";
    default:
      return "not run";
  }
}

export function EvidenceDerivedReviewTab({
  ctx,
  onGoToArtifacts,
}: {
  ctx: EvidenceDetailCtx;
  onGoToArtifacts?: () => void;
}) {
  const expansionCopy = useExpansionCopy();
  const { evidenceId, workspace } = ctx;
  const { activeWorkspaceId } = usePlatformContext();
  // The record's workspace. The review-workflow row names it when one exists;
  // otherwise (a Personal record, or a record with no workflow row yet) the
  // active workspace is offered and the SERVER binds it to the record or
  // answers 404 — the client never decides tenancy (UC-DER-010).
  const teamId = workspace.reviewWorkflow?.teamId ?? activeWorkspaceId ?? null;
  const [offset, setOffset] = useState(0);
  const { state, generate, refresh } = useDerivedReview({ evidenceId, teamId, offset, limit: PAGE_SIZE });
  const [busy, setBusy] = useState(false);
  const [actionNote, setActionNote] = useState<string | null>(null);

  const data = state.data;
  // T-141 (audit JRN-08 e) — a failed status read is NOT "not requested": with
  // no answer at all the status is unknown, Generate is not offered, and the
  // failure is said with Retry.
  const readFailed = state.error !== null && data === null;
  const status = data?.status.status ?? (readFailed ? "UNKNOWN" : "NOT_REQUESTED");
  const projection = (data?.projection ?? null) as (DerivedReviewProjection & ProjectionExtras) | null;
  const release: ReleaseState | null = data?.release ?? null;
  const keyframeUrls = data?.keyframeBytesUrls ?? {};
  const inFlight = status === "PENDING" || status === "PROCESSING";
  const ocrStatus = ocrStatusOf(projection);
  const ocrOutcome = projection?.ocrOutcome ?? null;
  const ocrCounts = projection?.ocrCounts ?? null;

  const runGenerate = async (regenerate: boolean) => {
    setBusy(true);
    setActionNote(null);
    try {
      const res = await generate(regenerate);
      if (!res.ok) {
        setActionNote("The request could not be sent. Try again.");
      } else if (!res.queued) {
        setActionNote("Nothing new was started — the current derived review is up to date.");
      }
    } finally {
      setBusy(false);
    }
  };

  const coverageLabel = useMemo(() => {
    if (!projection) return null;
    return derivedReviewCoverage(projection) === "COMPLETE" ? "Complete" : "Partial";
  }, [projection]);

  if (!teamId) {
    return (
      <div className="evidence-detail-section">
        <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-section-title">
          <Sparkles size={16} strokeWidth={2.1} aria-hidden="true" />{expansionCopy.text(" Derived Review")}</h3>
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-muted uc4-derived-card">{expansionCopy.text("Derived Review runs in the workspace a record belongs to. This record's workspace could not be determined from the current session — switch to the workspace that holds it to generate or read its derived review.")}</p>
      </div>
    );
  }

  return (
    <div data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="evidence-detail-section">
      <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-section-title">
        <Sparkles size={16} strokeWidth={2.1} aria-hidden="true" />{expansionCopy.text(" Derived Review")}</h3>

      {/* Standing DERIVED disclaimer — this is not original acquisition. */}
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-muted uc4-derived-intro">{expansionCopy.text("Machine-derived, source-linked review material reconstructed from the original screen evidence. It is ")}<strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("not")}</strong>{expansionCopy.text(" original acquisition: a visible sender label is not a verified identity, a displayed timestamp is not a provider-verified time, and machine-extracted text is not verified truth. Every block links back to its source.")}</p>

      {/* Status + actions matrix */}
      <div className="evidence-detail-extract-card uc4-derived-card">
        <DerivedStatusRow
          status={status}
          coverageLabel={coverageLabel}
          ocrStatus={ocrStatus}
          lastError={data?.status.lastError ?? null}
          loading={state.loading}
          errorCode={state.error?.code ?? null}
        />
        {expansionCopy.text(readFailed ? (
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-muted uc4-derived-error" role="alert" data-derived-review-read-error>{expansionCopy.text("The derived review status could not be loaded, so whether one exists is unknown.")}{expansionCopy.text(" ")}
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" className="app-btn" onClick={() => void refresh()} disabled={state.loading}>{expansionCopy.text("Retry")}</button>
          </p>
        ) : null)}
        <div className="uc4-derived-actions">
          {expansionCopy.text(status === "NOT_REQUESTED" && (
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="app-btn app-btn-primary"
              disabled={busy}
              onClick={() => void runGenerate(false)}
            >{expansionCopy.text("Generate Derived Review")}</button>
          ))}
          {expansionCopy.text((status === "FAILED" || status === "DISMISSED") && (
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="app-btn app-btn-primary"
              disabled={busy}
              onClick={() => void runGenerate(true)}
            >{expansionCopy.text("Retry")}</button>
          ))}
          {expansionCopy.text((status === "COMPLETED" || (projection && !inFlight && status !== "FAILED" && status !== "DISMISSED")) && (
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="app-btn"
              disabled={busy || inFlight}
              onClick={() => void runGenerate(true)}
            >{expansionCopy.text("Regenerate")}</button>
          ))}
        </div>
        {expansionCopy.text(actionNote && <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-muted">{expansionCopy.text(actionNote)}</p>)}
      </div>

      {/* UC-DER-002 — the reconstructed text is the screen content itself. */}
      {expansionCopy.text(release && !release.allowed && (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-muted uc4-derived-card" role="status">{expansionCopy.text("The derived review content is not available to you for this record")}{expansionCopy.text(release.code === "ACCESS_DENIED"
            ? " — your role in this workspace does not include access to the original content."
            : release.code === "PERSONAL_OWNER_REQUIRED"
              ? " — it is available only to the owner of this personal record."
              : release.code === "BLOCKED_BY_HOLD"
                ? " — the record is under a legal hold."
                : release.code === "BLOCKED_BY_LIFECYCLE"
                  ? " — the record is in the trash or bound for destruction."
                  : " — its release is blocked by workspace policy.")}{expansionCopy.text(" ")}{expansionCopy.text("The run status above is still shown.")}</p>
      ))}

      {/* Coverage + limitations + transformation versions */}
      {expansionCopy.text(projection && (
        <div className="evidence-detail-extract-card uc4-derived-card">
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-muted">{expansionCopy.text("Coverage ")}<strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(coverageLabel)}</strong>{expansionCopy.text(" · OCR")}{expansionCopy.text(" ")}
            {expansionCopy.text(ocrOutcome ? OCR_OUTCOME_LABELS[ocrOutcome] : ocrLabel(ocrStatus))}
            {expansionCopy.text(ocrStatus === "ENABLED" && projection.ocrLanguage ? ` (${projection.ocrLanguage})` : "")}{expansionCopy.text(" · Acquisition ")}{expansionCopy.text(projection.acquisitionComplete ? "complete" : "interrupted")}{expansionCopy.text(" ·")}{expansionCopy.text(" ")}
            {projection.stats.keyframeCount}{expansionCopy.text(" keyframes ·")}{expansionCopy.text(" ")}
            {projection.blockTotal}{expansionCopy.text(" reconstructed blocks")}</p>
          {expansionCopy.text(ocrCounts && ocrCounts.keyframesAttempted > 0 && (
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-muted uc4-derived-ocr-counts">{expansionCopy.text("OCR read ")}{ocrCounts.keyframesSucceeded}{expansionCopy.text(" of ")}{ocrCounts.keyframesAttempted}{expansionCopy.text(" keyframes")}{expansionCopy.text(ocrCounts.keyframesFailed > 0 ? ` · failed on ${ocrCounts.keyframesFailed}` : "")}
            </p>
          ))}
          {expansionCopy.text(projection.ocrLanguages && projection.ocrLanguages.missing.length > 0 && (
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-muted">{expansionCopy.text("OCR language models not installed: ")}{expansionCopy.text(projection.ocrLanguages.missing.join(", "))}
            </p>
          ))}
          {expansionCopy.text(projection.generation && (
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-muted">{expansionCopy.text("Generation ")}{projection.generation.generation}
              {expansionCopy.text(projection.generation.supersedesGeneration
                ? ` (replaces generation ${projection.generation.supersedesGeneration}, which is kept)`
                : "")}{expansionCopy.text(" ")}{expansionCopy.text("· generated ")}{formatUserDateTime(projection.generatedAtUtc)}
              {expansionCopy.text(projection.generation.toolVersions.ffmpeg
                ? ` · ffmpeg ${projection.generation.toolVersions.ffmpeg}`
                : "")}
              {expansionCopy.text(projection.generation.toolVersions.tesseract
                ? ` · tesseract ${projection.generation.toolVersions.tesseract}`
                : "")}
            </p>
          ))}
          {expansionCopy.text(projection.limitations.length > 0 && (
            <ul className="evidence-detail-muted">
              {expansionCopy.text(projection.limitations.map((l) => (
                <li key={l}>{expansionCopy.text(LIMITATION_LABELS[l] ?? l)}</li>
              )))}
            </ul>
          ))}
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-muted uc4-derived-versions">
            {projection.transformationVersions.keyframe}{expansionCopy.text(" ·")}{expansionCopy.text(" ")}
            {projection.transformationVersions.ocr}{expansionCopy.text(" ·")}{expansionCopy.text(" ")}
            {projection.transformationVersions.reconstruction}
          </p>
        </div>
      ))}

      {/* Reconstructed blocks */}
      {expansionCopy.text(projection && projection.blocks.length > 0 ? (
        <>
          <ol className="uc4-derived-block-list">
            {expansionCopy.text(projection.blocks.map((b) => (
              <DerivedBlockRow
                key={b.blockId}
                block={b as DerivedReviewBlock & BlockExtras}
                sessionTimeline={projection.offsetTimeline === "SESSION"}
                keyframeUrls={keyframeUrls}
                onOpenOriginal={onGoToArtifacts}
              />
            )))}
          </ol>
          {expansionCopy.text(projection.blockTotal > PAGE_SIZE && (
            <div className="uc4-derived-pager">
              <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                type="button"
                className="app-btn"
                disabled={offset === 0}
                onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
              >{expansionCopy.text("Previous")}</button>
              <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-muted uc4-derived-pageinfo">
                {expansionCopy.text(offset + 1)}{expansionCopy.text("–")}{expansionCopy.text(Math.min(offset + PAGE_SIZE, projection.blockTotal))}{expansionCopy.text(" of")}{expansionCopy.text(" ")}
                {projection.blockTotal}
              </span>
              <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                type="button"
                className="app-btn"
                disabled={offset + PAGE_SIZE >= projection.blockTotal}
                onClick={() => setOffset(offset + PAGE_SIZE)}
              >{expansionCopy.text("Next")}</button>
            </div>
          ))}
        </>
      ) : projection && projection.blocks.length === 0 ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-muted uc4-derived-card">
          {expansionCopy.text(emptyReviewSentence(ocrOutcome, ocrStatus))}
        </p>
      ) : status === "NOT_REQUESTED" ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-muted uc4-derived-card">{expansionCopy.text("No derived review has been generated for this evidence yet.")}</p>
      ) : null)}
    </div>
  );
}

function DerivedStatusRow({
  status,
  coverageLabel,
  ocrStatus,
  lastError,
  loading,
  errorCode,
}: {
  status: string;
  coverageLabel: string | null;
  ocrStatus: OcrStatus | null;
  lastError: string | null;
  loading: boolean;
  errorCode: string | null;
}) {
  const expansionCopy = useExpansionCopy();
  const label =
    status === "PROCESSING" || status === "PENDING"
      ? "Processing…"
      : status === "COMPLETED"
        ? coverageLabel === "Partial"
          ? "Complete (partial coverage)"
          : "Complete"
        : status === "FAILED"
          ? "Failed"
          : status === "DISMISSED"
            ? "Dismissed — retry to generate a new review"
            : status === "UNKNOWN"
              ? "Unknown (could not be loaded)"
              : "Not requested";
  return (
    <div data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}>
      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-muted">{expansionCopy.text("Status: ")}<strong>{label}</strong>
        {expansionCopy.text(loading ? " · refreshing…" : "")}
        {expansionCopy.text(ocrStatus === "DISABLED_BY_POLICY" ? " · OCR disabled by workspace policy" : "")}
        {expansionCopy.text(ocrStatus === "RUNTIME_UNAVAILABLE" ? " · OCR engine unavailable" : "")}
      </span>
      {expansionCopy.text(status === "FAILED" && lastError && (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-muted uc4-derived-error">{expansionCopy.text(lastError)}</p>
      ))}
      {expansionCopy.text(errorCode && (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-muted uc4-derived-error">{expansionCopy.text("Could not load derived review (")}{errorCode}{expansionCopy.text(").")}</p>
      ))}
    </div>
  );
}

function DerivedBlockRow({
  block,
  sessionTimeline,
  keyframeUrls,
  onOpenOriginal,
}: {
  block: DerivedReviewBlock & BlockExtras;
  /** Offsets are recording (session) time rather than time into the part. */
  sessionTimeline?: boolean;
  keyframeUrls: Record<string, string | null>;
  onOpenOriginal?: () => void;
}) {
  const expansionCopy = useExpansionCopy();
  const [showSource, setShowSource] = useState(false);
  const kfUrls = block.sources
    .flatMap((s) => s.keyframeIds)
    .map((id) => keyframeUrls[id])
    .filter((u): u is string => !!u);

  return (
    <li data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="evidence-detail-extract-card uc4-derived-block">
      <div className="uc4-derived-block-head">
        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-status-text uc4-derived-block-kind">{expansionCopy.text(identifierLabel(block.kind))}</span>
        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="uc4-derived-block-text">{expansionCopy.text(block.text || "—")}</span>
      </div>
      <div className="evidence-detail-muted uc4-derived-block-meta">{expansionCopy.text("Observed in ")}{block.observedInFrames} {expansionCopy.text(block.observedInFrames === 1 ? "frame" : "frames")}{expansionCopy.text(" · overlap ")}{expansionCopy.text(identifierLabel(block.confidence))}
        {expansionCopy.text(block.possibleDuplicateOf ? " · possible repeat of the block above (unproven)" : "")}
        {expansionCopy.text(" · ")}
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          type="button"
          className="uc4-derived-linkbtn"
          onClick={() => setShowSource((v) => !v)}
        >
          {expansionCopy.text(showSource ? "Hide source" : "View source")}
        </button>
      </div>
      {expansionCopy.text(showSource && (
        <div className="uc4-derived-source">
          {expansionCopy.text(block.sources.map((s, i) => (
            <div key={`${s.evidencePartId}-${i}`} className="evidence-detail-muted uc4-derived-source-line">{expansionCopy.text("Source part ")}<code>{expansionCopy.text(s.evidencePartId.slice(0, 8))}{expansionCopy.text("…")}</code>{expansionCopy.text(" ·")}{expansionCopy.text(" ")}
              {expansionCopy.text(sessionTimeline ? "recording time " : "")}
              {expansionCopy.text((s.offsetMsRange[0] / 1000).toFixed(1))}{expansionCopy.text("s–")}{expansionCopy.text((s.offsetMsRange[1] / 1000).toFixed(1))}{expansionCopy.text("s")}</div>
          )))}
          {expansionCopy.text(kfUrls.length > 0 && (
            <div className="uc4-derived-thumbs">
              {expansionCopy.text(kfUrls.slice(0, 6).map((u) => (
                <DerivedKeyframeThumb key={u} url={u} />
              )))}
            </div>
          ))}
          {expansionCopy.text(onOpenOriginal && (
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="app-btn uc4-derived-open-original"
              onClick={onOpenOriginal}
            >{expansionCopy.text("Open Original")}</button>
          ))}
        </div>
      ))}
    </li>
  );
}

/**
 * UC-DER-012 — the keyframe bytes route is authenticated and cross-origin;
 * without `crossOrigin="use-credentials"` the browser omits the session cookie
 * and the image 401s (the same fix the Technical Appendix panel carries). A
 * failed load says so instead of leaving a broken image.
 */
function DerivedKeyframeThumb({ url }: { url: string }) {
  const expansionCopy = useExpansionCopy();
  const [failed, setFailed] = useState(false);
  if (failed) {
    return <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-muted uc4-derived-thumb">{expansionCopy.text("Keyframe unavailable")}</span>;
  }
  return (
    <img data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      src={url}
      alt={expansionCopy.text("Derived source keyframe")}
      loading="lazy"
      crossOrigin="use-credentials"
      className="uc4-derived-thumb"
      onError={() => setFailed(true)}
    />
  );
}
