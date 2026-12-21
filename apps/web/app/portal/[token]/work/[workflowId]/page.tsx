"use client";
import {useCollaborationCopy as useExpansionCopy} from "../../../../../lib/collaboration-copy/use-collaboration-copy";

/**
 * PROOVRA Phase 2B — Portal review surface.
 *
 * Token-authenticated review surface for an assigned workflow. Renders:
 *   - the disclosure package the grant carries, as a download. A workspace evidence
 *     page cannot be framed here: the reviewer has no session on it, and the app
 *     refuses to be framed at all, so the frame this page held stayed blank.
 *   - threaded comment panel
 *   - decision panel with bounded verdicts
 *
 * Hard rules:
 *   * Watermark overlay never blocks the bytes underneath
 *     (`pointer-events: none`).
 *   * Decision submission requires bounded rationale for non-APPROVE.
 *   * REVIEW_OPENED activity is emitted on first mount.
 */

import { use, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";

import {
  EXTERNAL_DECISION_VERDICTS,
  identifierLabel,
  type ExternalDecisionVerdict,
  type ExternalPortalProjection,
} from "@proovra/shared";

import { WatermarkOverlay } from "../../../../../components/external-portal/WatermarkOverlay";
import { PortalMfaCodeStep } from "../../../../../components/external-portal/PortalMfaCodeStep";
import { PortalDenialNotice } from "../../../../../components/external-portal/PortalDenialNotice";

import {
  authenticate,
  clearSessionId,
  fetchComments,
  fetchDecisions,
  fetchPortalDashboard,
  fetchReviewPackage,
  getSessionId,
  isPortalMfaDenial,
  markReviewOpened,
  postComment,
  portalPathFor,
  readPortalFailure,
  resolvePortalBearer,
  submitDecision,
  type PortalComment,
  type PortalDecision,
  type PortalMfaDetail,
} from "../../../../../lib/external-portal/portal-client";
import { formatUserDateTime } from "../../../../../lib/date";
import { toSafeUserError } from "../../../../../lib/feedback/toSafeUserError";

/**
 * Batch J — the reviewer's recorded decision, read back from
 * GET /v1/portal/work/:workflowId/decisions (scoped server-side to this
 * reviewer's grant). A reviewer who reloads now sees what they recorded;
 * a submission is announced only once this reread shows it.
 */
type DecisionState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "ready"; decision: PortalDecision | null }
  | { kind: "denied" }
  | { kind: "failed"; message: string };

/**
 * D58 — denials that mean the SESSION is gone (or cannot be checked), not
 * that this one request was refused. Any request on the page can meet them
 * once an operator ends the session, so they replace the page with the
 * portal denial notice and its way back.
 */
const SESSION_LOSS_DENIALS = new Set([
  "SESSION_ENDED",
  "SESSION_UNAVAILABLE",
  "INACTIVITY_TIMEOUT",
  // The grant itself ended: revocation and expiry reach an open page this way.
  "TOKEN_REVOKED",
  "TOKEN_EXPIRED",
  "TOKEN_INVALID",
]);

function portalStatus(err: unknown): number {
  const s = (err as { status?: unknown } | null)?.status;
  return typeof s === "number" ? s : 0;
}

export default function PortalReviewPage({
  params,
}: {
  params: Promise<{ token: string; workflowId: string }>;
}) {
  const expansionCopy = useExpansionCopy();
  const { token, workflowId } = use(params);
  const [projection, setProjection] = useState<ExternalPortalProjection | null>(
    null,
  );
  const [comments, setComments] = useState<PortalComment[]>([]);
  const [replyDraft, setReplyDraft] = useState<Record<string, string>>({});
  const [rootDraft, setRootDraft] = useState("");
  const [commentError, setCommentError] = useState<string | null>(null);
  const [denial, setDenial] = useState<string | null>(null);
  const [mfaStep, setMfaStep] = useState<{
    denial: string;
    detail: PortalMfaDetail | null;
  } | null>(null);
  const [verdictRationale, setVerdictRationale] = useState("");
  const [decisionStatus, setDecisionStatus] = useState<string | null>(null);
  const [decisionState, setDecisionState] = useState<DecisionState>({ kind: "idle" });
  const [deciding, setDeciding] = useState(false);
  const decisionSeq = useRef(0);
  // PRO-NC-09 (matrix review NEW-RG-27-3) — "viewed" is a record the workspace
  // relies on: sent once, only after the review material was actually opened,
  // and a decision is offered only after that (the API refuses both before the
  // material is released to this grant: MATERIAL_NOT_OPENED).
  const [materialOpened, setMaterialOpened] = useState(false);
  const viewed = useRef(false);
  const onMaterialOpened = useCallback(() => {
    setMaterialOpened(true);
    if (viewed.current) return;
    viewed.current = true;
    void markReviewOpened(workflowId).catch(() => {
      /* non-fatal */
    });
  }, [workflowId]);

  // D58 — route a lost session (or a lapsed MFA satisfaction) met by ANY
  // request to the page-level handling. Returns true when it took the error.
  const takeSessionLoss = useCallback((err: unknown): boolean => {
    const failure = readPortalFailure(err);
    if (failure.denial && isPortalMfaDenial(failure.denial)) {
      setMfaStep({ denial: failure.denial, detail: failure.mfa });
      return true;
    }
    if (failure.denial && SESSION_LOSS_DENIALS.has(failure.denial)) {
      setDenial(failure.denial);
      return true;
    }
    return false;
  }, []);

  const loadDecision = useCallback(async (): Promise<PortalDecision | null | undefined> => {
    const seq = ++decisionSeq.current;
    setDecisionState((prev) => (prev.kind === "ready" ? prev : { kind: "loading" }));
    try {
      const rows = await fetchDecisions(workflowId);
      const mine = rows.find((d) => d.workflowId === workflowId) ?? null;
      if (seq === decisionSeq.current) setDecisionState({ kind: "ready", decision: mine });
      return mine;
    } catch (err) {
      if (seq === decisionSeq.current && !takeSessionLoss(err)) {
        const status = portalStatus(err);
        setDecisionState(
          status === 403 || status === 404
            ? { kind: "denied" }
            : {
                kind: "failed",
                message: toSafeUserError(err, {
                  message: "Your recorded decision could not be loaded. Refresh to try again.",
                }).message,
              },
        );
      }
      return undefined;
    }
  }, [workflowId, takeSessionLoss]);

  const reauth = useCallback(async () => {
    // PRO-R1-04 — the path carries no credential: the bearer is this tab's.
    const { bearer, legacy } = resolvePortalBearer(token);
    if (legacy && typeof window !== "undefined") {
      window.history.replaceState(null, "", portalPathFor(`/work/${workflowId}`));
    }
    if (!bearer) {
      setDenial("TOKEN_INVALID");
      return false;
    }
    try {
      await authenticate({
        token: bearer,
        existingSessionId: getSessionId() ?? undefined,
      });
      return true;
    } catch (err) {
      // D27 — a lapsed MFA satisfaction is answered with the code step.
      const failure = readPortalFailure(err);
      if (failure.denial && isPortalMfaDenial(failure.denial)) {
        setMfaStep({ denial: failure.denial, detail: failure.mfa });
      } else {
        setDenial(failure.denial ?? "TOKEN_INVALID");
      }
      return false;
    }
  }, [token, workflowId]);

  const refresh = useCallback(async () => {
    const ok = await reauth();
    if (!ok) return;
    try {
      const proj = await fetchPortalDashboard();
      setProjection(proj);
      const c = await fetchComments(workflowId);
      setComments(c);
      const caps = proj.reviewer.capabilities as ReadonlyArray<string>;
      if (caps.includes("portal.decide") || caps.includes("portal.history.read")) {
        void loadDecision();
      }
    } catch (err) {
      // D27 — a lapsed MFA satisfaction is answered with the code step.
      const failure = readPortalFailure(err);
      if (failure.denial && isPortalMfaDenial(failure.denial)) {
        setMfaStep({ denial: failure.denial, detail: failure.mfa });
      } else {
        setDenial(failure.denial ?? "TOKEN_INVALID");
      }
    }
  }, [reauth, workflowId, loadDecision]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const onSubmitDecision = useCallback(
    async (verdict: ExternalDecisionVerdict) => {
      if (
        verdict !== "APPROVE" &&
        (verdictRationale.length === 0 || verdictRationale.length > 600)
      ) {
        setDecisionStatus(
          "Bounded rationale (≤ 600 chars) required for this verdict.",
        );
        return;
      }
      if (deciding) return;
      setDeciding(true);
      setDecisionStatus(null);
      try {
        let replaced = false;
        try {
          const res = await submitDecision({
            workflowId,
            verdict,
            rationale:
              verdict === "APPROVE" ? undefined : verdictRationale.slice(0, 600),
          });
          replaced = res.replaced;
        } catch (err) {
          if (takeSessionLoss(err)) return;
          const status = portalStatus(err);
          if (readPortalFailure(err).denial === "MATERIAL_NOT_OPENED") {
            setMaterialOpened(false);
            setDecisionStatus("Open the review material before recording a decision.");
            return;
          }
          setDecisionStatus(
            status === 403
              ? "Your role cannot record a decision on this review."
              : status === 409
                ? "The decision was not accepted. Check the rationale and try again."
                : toSafeUserError(err, {
                    message: "Your decision could not be recorded. Nothing was changed.",
                  }).message,
          );
          return;
        }
        const reread = await loadDecision();
        if (reread && reread.verdict === verdict) {
          setDecisionStatus(
            `Decision recorded: ${identifierLabel(verdict)}${replaced ? ". It replaces your previous decision." : "."}`,
          );
          setVerdictRationale("");
        } else {
          setDecisionStatus(
            reread === undefined
              ? "Your decision was sent, but it could not be reloaded to confirm it. Refresh before deciding again."
              : "Your decision was sent, but the saved record does not show it yet. Refresh before deciding again.",
          );
        }
      } finally {
        setDeciding(false);
      }
    },
    [workflowId, verdictRationale, deciding, loadDecision, takeSessionLoss],
  );

  // D58 — exchange the invitation token again WITHOUT the ended session id:
  // that opens a fresh session (an MFA grant is sent a fresh code and lands
  // on the code step). Drafts on this page are kept.
  const signInAgain = () => {
    clearSessionId();
    setDenial(null);
    void refresh();
  };

  if (mfaStep) {
    return (
      <main
        data-portal-mfa-gate
        style={{ maxWidth: 480, margin: "0 auto", padding: "40px 16px" }}
      >
        <h1 style={{ fontSize: 20, margin: 0 }}>{expansionCopy.text("Confirm it is you")}</h1>
        <PortalMfaCodeStep
          token={decodeURIComponent(token)}
          denial={mfaStep.denial}
          detail={mfaStep.detail}
          existingSessionId={getSessionId()}
          onVerified={() => {
            setMfaStep(null);
            void refresh();
          }}
        />
      </main>
    );
  }

  if (denial) {
    return (
      <main data-portal-denied style={{ maxWidth: 480, margin: "0 auto", padding: 40, textAlign: "center" }}>
        <PortalDenialNotice
          denial={denial}
          onReauthenticate={signInAgain}
          onRetry={() => {
            setDenial(null);
            void refresh();
          }}
        />
      </main>
    );
  }
  if (!projection) {
    return <main style={{ padding: 40, textAlign: "center" }}>{expansionCopy.text("Loading…")}</main>;
  }

  const watermark = projection.watermark.signedToken;

  return (
    <main
      data-portal-review-surface
      data-portal-workflow-id={workflowId}
      data-portal-watermark-policy={projection.watermark.policy}
      style={{
        maxWidth: 1280,
        margin: "0 auto",
        padding: "16px 18px",
        fontFamily: "Inter, system-ui, sans-serif",
        color: "#0f172a",
      }}
    >
      <header style={{ display: "flex", gap: 10, alignItems: "center", marginBottom: 10 }}>
        <Link
          href={portalPathFor()}
          data-portal-back
          style={{ fontSize: 12, color: "#0f172a", textDecoration: "underline" }}
        >{expansionCopy.text("← Back to dashboard")}</Link>
        <span style={{ flex: 1 }} />
        <small style={{ color: "#475569" }}>{expansionCopy.text("Reviewer: ")}{projection.reviewer.email}{expansionCopy.text(" · Role:")}{" "}
          {expansionCopy.text(identifierLabel(projection.reviewer.role))}
        </small>
      </header>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "1fr 380px",
          gap: 14,
        }}
      >
        <section
          data-portal-evidence-frame
          style={{
            position: "relative",
            background: "#fafafa",
            border: "1px solid rgba(15, 23, 42, 0.08)",
            borderRadius: 12,
            padding: 8,
            minHeight: 420,
            overflow: "hidden",
          }}
        >
          <PortalPackagePanel workflowId={workflowId} onOpened={onMaterialOpened} />
          <WatermarkOverlay watermark={watermark} />
        </section>

        <aside style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <DecisionPanel
            capabilities={projection.reviewer.capabilities}
            rationale={verdictRationale}
            onRationale={setVerdictRationale}
            onDecide={onSubmitDecision}
            status={decisionStatus}
            busy={deciding}
            decision={decisionState}
            onRetry={() => void loadDecision()}
            materialOpened={materialOpened}
          />
          <CommentsPanel
            canComment={(projection.reviewer.capabilities as ReadonlyArray<string>).includes("portal.comment")}
            comments={comments}
            rootDraft={rootDraft}
            onRootDraft={setRootDraft}
            replyDraft={replyDraft}
            onReplyDraft={(id, v) =>
              setReplyDraft((d) => ({ ...d, [id]: v }))
            }
            postError={commentError}
            onPostRoot={async () => {
              const body = rootDraft.trim();
              if (!body) return;
              try {
                await postComment({ workflowId, body });
              } catch (err) {
                if (takeSessionLoss(err)) return;
                setCommentError(commentFailure(err));
                return;
              }
              setCommentError(null);
              setRootDraft("");
              await refresh();
            }}
            onPostReply={async (parentId) => {
              const body = (replyDraft[parentId] ?? "").trim();
              if (!body) return;
              try {
                await postComment({
                  workflowId,
                  body,
                  parentCommentId: parentId,
                });
              } catch (err) {
                if (takeSessionLoss(err)) return;
                setCommentError(commentFailure(err));
                return;
              }
              setCommentError(null);
              setReplyDraft((d) => ({ ...d, [parentId]: "" }));
              await refresh();
            }}
          />
        </aside>
      </div>
    </main>
  );
}

function DecisionPanel({
  capabilities,
  rationale,
  onRationale,
  onDecide,
  status,
  busy,
  decision,
  onRetry,
  materialOpened,
}: {
  capabilities: ReadonlyArray<string>;
  rationale: string;
  onRationale: (v: string) => void;
  onDecide: (v: ExternalDecisionVerdict) => Promise<void>;
  status: string | null;
  busy: boolean;
  decision: DecisionState;
  onRetry: () => void;
  /** NEW-RG-27-3 — the decision controls appear only once the material was opened. */
  materialOpened: boolean;
}) {
  const expansionCopy = useExpansionCopy();
  const canDecide = capabilities.includes("portal.decide");
  const canReadHistory = canDecide || capabilities.includes("portal.history.read");
  return (
    <section
      data-portal-decision-panel
      style={{
        background: "#fff",
        border: "1px solid rgba(15, 23, 42, 0.08)",
        borderRadius: 12,
        padding: 12,
      }}
    >
      <h3 style={{ fontSize: 13, marginTop: 0 }}>{expansionCopy.text("Decision")}</h3>
      <div data-portal-recorded-decision style={{ fontSize: 12, marginBottom: 8, overflowWrap: "anywhere" }}>
        {!canReadHistory ? (
          <p style={{ margin: 0 }}>{expansionCopy.text("Your role cannot view recorded decisions for this review.")}</p>
        ) : decision.kind === "idle" || decision.kind === "loading" ? (
          <p role="status" style={{ margin: 0 }}>{expansionCopy.text("Loading your recorded decision…")}</p>
        ) : decision.kind === "denied" ? (
          <p role="alert" style={{ margin: 0 }}>{expansionCopy.text("Your recorded decision is not available for this review.")}</p>
        ) : decision.kind === "failed" ? (
          <p role="alert" style={{ margin: 0 }}>
            {decision.message}{" "}
            <button type="button" onClick={onRetry} style={btnPrimary}>{expansionCopy.text("Retry")}</button>
          </p>
        ) : decision.decision ? (
          <dl style={{ margin: 0, display: "grid", gap: 2 }}>
            <dt style={{ fontWeight: 600 }}>{expansionCopy.text("Your recorded decision")}</dt>
            <dd style={{ margin: 0 }}>{expansionCopy.text(identifierLabel(decision.decision.verdict))}</dd>
            <dt style={{ fontWeight: 600 }}>{expansionCopy.text("Recorded")}</dt>
            <dd style={{ margin: 0 }}>
              <time dateTime={decision.decision.submittedAtUtc}>
                {formatUserDateTime(decision.decision.submittedAtUtc)}
              </time>
            </dd>
            <dt style={{ fontWeight: 600 }}>{expansionCopy.text("Rationale")}</dt>
            <dd style={{ margin: 0 }}>{decision.decision.rationale ?? expansionCopy.text("No rationale recorded.")}</dd>
          </dl>
        ) : (
          <p style={{ margin: 0 }}>{expansionCopy.text("You have not recorded a decision for this review yet.")}</p>
        )}
        {canDecide && decision.kind === "ready" && decision.decision ? (
          <p style={{ margin: "4px 0 0" }}>{expansionCopy.text("Submitting again replaces this decision.")}</p>
        ) : null}
      </div>
      {!canDecide ? (
        <p style={{ color: "#475569", fontSize: 12 }}>{expansionCopy.text("Your role is read-only for decisions. You may still annotate and comment when permitted.")}</p>
      ) : !materialOpened ? (
        <>
          <p data-portal-decision-needs-material style={{ color: "#475569", fontSize: 12 }}>{expansionCopy.text("Open the review material first. A decision can be recorded once you have opened it.")}</p>
          {status ? (
            <small data-portal-decision-status role="status" style={{ fontSize: 11 }}>
              {status}
            </small>
          ) : null}
        </>
      ) : (
        <>
          <textarea
            data-portal-decision-rationale
            rows={3}
            value={rationale}
            onChange={(e) => onRationale(e.target.value)}
            placeholder={expansionCopy.text("Bounded rationale (≤ 600 chars). Required for non-APPROVE verdicts.")}
            style={{
              width: "100%",
              padding: 6,
              fontSize: 12,
              border: "1px solid #cbd5e1",
              borderRadius: 6,
              boxSizing: "border-box",
            }}
          />
          <div style={{ display: "flex", gap: 6, marginTop: 8, flexWrap: "wrap" }}>
            {EXTERNAL_DECISION_VERDICTS.map((v) => (
              <button
                key={v}
                type="button"
                data-portal-decision-btn={v}
                disabled={busy}
                aria-busy={busy || undefined}
                onClick={() => onDecide(v as ExternalDecisionVerdict)}
                style={{
                  padding: "4px 10px",
                  borderRadius: 8,
                  border: "1px solid #0f172a",
                  background:
                    v === "APPROVE"
                      ? "#16a34a"
                      : v === "REJECT"
                      ? "#dc2626"
                      : "#0f172a",
                  color: "#fafafa",
                  fontSize: 11,
                  fontWeight: 600,
                  cursor: busy ? "not-allowed" : "pointer",
                }}
              >
                {expansionCopy.text(identifierLabel(v))}
              </button>
            ))}
          </div>
          {status ? (
            <small
              data-portal-decision-status
              role="status"
              style={{ color: "#475569", display: "block", marginTop: 6 }}
            >
              {status}
            </small>
          ) : null}
        </>
      )}
    </section>
  );
}

const PACKAGE_REFUSALS: Record<string, string> = {
  package_download_not_granted: "Your access does not include the file for this review. Ask the person who invited you.",
  external_disclosure_not_issued: "The file for this review has not been issued yet. Ask the person who invited you.",
  package_file_unavailable: "The file for this review is unavailable right now. Try again later.",
};

/** The one rendition a grant carries. Refusals say why, in product language. */
function PortalPackagePanel({ workflowId, onOpened }: { workflowId: string; onOpened: () => void }) {
  const expansionCopy = useExpansionCopy();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const download = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const released = await fetchReviewPackage(workflowId);
      // The release is recorded by the API before the URL is returned: the
      // material counts as opened from here (NEW-RG-27-3).
      onOpened();
      window.location.assign(released.url);
    } catch (err) {
      const { code } = readPortalFailure(err);
      setMessage(
        (code ? PACKAGE_REFUSALS[code] : undefined) ??
          toSafeUserError(err, { message: "The file could not be opened. Try again." }).message,
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <div data-portal-package-panel style={{ padding: 16 }}>
      <p style={{ marginTop: 0, fontSize: 14 }}>{expansionCopy.text("The file for this review is released as a disclosure package.")}</p>
      <button type="button" data-portal-package-download disabled={busy} onClick={() => void download()}>
        {busy ? expansionCopy.text("Opening…") : expansionCopy.text("Download the package")}
      </button>
      {message ? (
        <p role="alert" data-portal-package-message style={{ fontSize: 13 }}>
          {expansionCopy.text(message)}
        </p>
      ) : null}
    </div>
  );
}

/** Comment posts that fail for any reason other than a lost session. */
function commentFailure(err: unknown): string {
  return toSafeUserError(err, {
    message: "Your comment could not be posted. It is still in the box; try again.",
  }).message;
}

function CommentsPanel({
  canComment = true,
  comments,
  rootDraft,
  onRootDraft,
  replyDraft,
  onReplyDraft,
  onPostRoot,
  onPostReply,
  postError,
}: {
  /**
   * PRO-R1-14 (WS-ENT) — posting and replying require portal.comment (the
   * server's check); an EXTERNAL_OBSERVER reads the thread without inputs
   * that could only fail.
   */
  canComment?: boolean;
  comments: PortalComment[];
  rootDraft: string;
  onRootDraft: (v: string) => void;
  replyDraft: Record<string, string>;
  onReplyDraft: (id: string, v: string) => void;
  onPostRoot: () => Promise<void>;
  onPostReply: (id: string) => Promise<void>;
  /** A refused or failed post, in product language; the draft is kept. */
  postError: string | null;
}) {
  const expansionCopy = useExpansionCopy();
  const roots = comments.filter((c) => c.parentCommentId === null);
  const repliesByRoot = comments.reduce<Record<string, PortalComment[]>>(
    (acc, c) => {
      if (c.parentCommentId !== null) {
        (acc[c.parentCommentId] = acc[c.parentCommentId] || []).push(c);
      }
      return acc;
    },
    {},
  );
  return (
    <section
      data-portal-comments-panel
      style={{
        background: "#fff",
        border: "1px solid rgba(15, 23, 42, 0.08)",
        borderRadius: 12,
        padding: 12,
      }}
    >
      <h3 style={{ fontSize: 13, marginTop: 0 }}>{expansionCopy.text("Review communication")}</h3>
      {postError ? (
        <p role="alert" data-portal-comment-error style={{ color: "#b91c1c", fontSize: 12, margin: "0 0 8px" }}>
          {postError}
        </p>
      ) : null}
      {canComment ? (
      <div style={{ display: "flex", gap: 6, marginBottom: 10 }}>
        <input
          data-portal-root-comment-input
          type="text"
          aria-label={expansionCopy.text("Comment on this review")}
          value={rootDraft}
          onChange={(e) => onRootDraft(e.target.value)}
          placeholder={expansionCopy.text("Add a comment to the workflow…")}
          style={{
            flex: 1,
            padding: "5px 7px",
            border: "1px solid #cbd5e1",
            borderRadius: 6,
            fontSize: 12,
          }}
        />
        <button
          type="button"
          data-portal-root-comment-submit
          onClick={() => void onPostRoot()}
          style={btnPrimary}
        >{expansionCopy.text("Post")}</button>
      </div>
      ) : (
        <p data-portal-comments-read-only style={{ color: "#475569", fontSize: 12, margin: "0 0 8px" }}>{expansionCopy.text("Your role on this review is read-only: you can read the discussion but not post to it.")}</p>
      )}
      {roots.length === 0 ? (
        <small style={{ color: "#475569", fontSize: 12 }}>{expansionCopy.text("No comments yet.")}</small>
      ) : (
        roots.map((r) => (
          <div
            key={r.id}
            data-portal-comment-thread={r.id}
            style={{
              padding: 8,
              border: "1px solid rgba(15, 23, 42, 0.08)",
              borderRadius: 8,
              marginBottom: 8,
            }}
          >
            <small style={{ color: "#64748b", fontSize: 11 }}>
              {r.authorDisplay ?? r.authorEmail ?? expansionCopy.text("Another reviewer")}{expansionCopy.text(" ·")}{" "}
              {formatUserDateTime(r.createdAt)}
            </small>
            <div style={{ fontSize: 13, marginTop: 2 }}>{r.body}</div>
            {(repliesByRoot[r.id] ?? []).map((rep) => (
              <div
                key={rep.id}
                data-portal-comment-reply={rep.id}
                style={{
                  marginTop: 6,
                  paddingLeft: 8,
                  borderLeft: "2px solid #e2e8f0",
                  fontSize: 12,
                }}
              >
                <small style={{ color: "#64748b", fontSize: 11 }}>
                  {rep.authorDisplay ?? rep.authorEmail ?? expansionCopy.text("Another reviewer")}
                </small>{" "}
                {rep.body}
              </div>
            ))}
            {canComment ? (
            <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
              <input
                data-portal-comment-reply-input={r.id}
                type="text"
                aria-label={expansionCopy.text("Reply to this comment")}
                value={replyDraft[r.id] ?? ""}
                onChange={(e) => onReplyDraft(r.id, e.target.value)}
                placeholder={expansionCopy.text("Reply…")}
                style={{
                  flex: 1,
                  padding: "4px 6px",
                  border: "1px solid #cbd5e1",
                  borderRadius: 6,
                  fontSize: 12,
                }}
              />
              <button
                type="button"
                data-portal-comment-reply-submit={r.id}
                onClick={() => void onPostReply(r.id)}
                style={btnPrimary}
              >{expansionCopy.text("Reply")}</button>
            </div>
            ) : null}
          </div>
        ))
      )}
    </section>
  );
}

const btnPrimary = {
  background: "var(--btn-primary-bg)",
  color: "#fafafa",
  border: "none",
  borderRadius: 6,
  fontSize: 11,
  padding: "5px 10px",
  fontWeight: 600,
  cursor: "pointer",
} as const;
