"use client";
import {useClosureCopy} from "../../../lib/closure-copy/use-closure-copy";
import { useAssuranceCopy as useExpansionCopy } from "../../../lib/assurance-copy/use-assurance-copy";

/**
 * Reusable Trust Center section list — 2026-07-18 canonical redesign.
 *
 * Renders the backend-published trust articles (METHODOLOGY /
 * AI_DISCLOSURE / SECURITY) inside the ONE canonical legal-document
 * shell (`LegalDocumentShell`), so authenticated trust documentation
 * uses the exact same hero family, page background, reading width, and
 * typography as the public /legal/[slug] pages. The legacy inline
 * admin-styled header/cards/raw preformatted bodies are deleted.
 *
 * Behavior preserved from Phase 4A:
 *  - 4-phase load state (loading / loaded / empty / degraded / error)
 *    with bounded vocabulary (no env names / stack traces),
 *  - drift badges,
 *  - all data-* contract markers.
 *
 * WHAT IT DELIBERATELY DOES NOT RENDER (2026-09-05)
 * -------------------------------------------------
 * `implementationReferences` — the repository paths each article declares as
 * the code that backs its claims. They were shown to every reader as
 * "Implementation references · N" over a list of
 * `services/api/src/...` and `packages/shared/src/...` paths.
 *
 * That is engineering evidence, not customer transparency: it tells a customer
 * where our controls live in our repository, which is a statement about our
 * source tree rather than about their data.
 *
 * The FIELD is untouched. It is canonical metadata with real internal
 * consumers — `security-claim-check.service.ts` verifies every declared path
 * still exists, which is what produces the drift state this page's badge
 * renders, and the organization Trust admin surface reports
 * `implementationReferencesOk` from the same check. Deleting the data would
 * break the very verification that makes the badge meaningful; only the
 * customer-facing rendering is gone.
 */

import { useCallback, useEffect, useState } from "react";

import {
  identifierLabel,
  type TrustArticleKind,
  type TrustArticleProjection,
} from "@proovra/shared";

import { apiFetch } from "../../../lib/api";
import { LegalDocumentShell } from "../../../components/legal/LegalDocumentShell";
import { LEGAL_META_CLASSES } from "../../../components/legal/legalArticleStyles";
import { DriftBadge } from "./_drift-badge";
import { ArticleVersionHistory } from "./_version-history";

type LoadState =
  | { phase: "loading" }
  | { phase: "loaded"; articles: ReadonlyArray<TrustArticleProjection> }
  | { phase: "empty" }
  | { phase: "degraded"; reason: string }
  | { phase: "error"; message: string };

type TrustArticleListResponse = {
  articles?: ReadonlyArray<TrustArticleProjection> | null;
  degraded?: boolean;
  reason?: string | null;
};

function degradedMessage(reason: string) {
  switch (reason) {
    case "SCHEMA_NOT_READY":
      return "This Trust Center section is temporarily degraded because the required backend schema is not ready yet.";
    case "DB_UNAVAILABLE":
      return "This Trust Center section is temporarily degraded because the database is unavailable.";
    case "ARTICLE_AUTO_SEED_FAILED":
      return "This Trust Center section is temporarily degraded because the canonical seed content could not be prepared.";
    case "ARTICLE_READ_FAILED":
    default:
      return "This Trust Center section is temporarily degraded because trust content could not be loaded safely.";
  }
}

/** Article bodies are stored as plain text — render as document paragraphs. */
function BodyParagraphs({ body }: { body: string }) {
  const blocks = body
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter((b) => b.length > 0);
  return (
    <>
      {blocks.map((block, i) => (
        <p key={i} style={{ whiteSpace: "pre-line" }}>
          {block.replace(/`/g, "")}
        </p>
      ))}
    </>
  );
}

export function TrustCenterSectionList({
  kind,
  title,
  description,
  anchor,
  heroChildren,
  beforeArticles,
  relatedLinks,
}: {
  kind: TrustArticleKind;
  title: string;
  description: string;
  anchor: string;
  /** Optional canonical hero callout slot (e.g. legal-counterpart link). */
  heroChildren?: React.ReactNode;
  /** Optional content rendered above the article sections, inside the doc card. */
  beforeArticles?: React.ReactNode;
  relatedLinks?: ReadonlyArray<{ label: string; href: string }>;
}) {
  const closureCopy = useClosureCopy();
  const expansionCopy = useExpansionCopy();
  const [state, setState] = useState<LoadState>({ phase: "loading" });
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setBusy(true);
    setState({ phase: "loading" });
    try {
      const res = (await apiFetch(`/v1/trust/articles?kind=${kind}`, {
        method: "GET",
      })) as TrustArticleListResponse | null;
      if (res?.degraded) {
        setState({
          phase: "degraded",
          reason: String(res.reason ?? "ARTICLE_READ_FAILED"),
        });
        return;
      }
      const list = (res?.articles ?? []) as ReadonlyArray<
        TrustArticleProjection
      >;
      if (list.length === 0) {
        setState({ phase: "empty" });
      } else {
        setState({ phase: "loaded", articles: list });
      }
    } catch {
      // Bounded operator-facing message. We never expose internal
      // error codes / env names / stack traces here.
      setState({
        phase: "error",
        message:
          "Trust Center articles could not be loaded. Press Retry to try again.",
      });
    } finally {
      setBusy(false);
    }
  }, [kind]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const articles = state.phase === "loaded" ? state.articles : [];

  return (
    <div data-closure-ui={closureCopy.locale} data-assurance-ui={expansionCopy.locale === "de" ? "de" : undefined} data-trust-center-page={anchor}>
      <LegalDocumentShell
        label={expansionCopy.text("Trust documentation")}
        title={expansionCopy.text(title)}
        summary={expansionCopy.text(description)}
        scope="WORKSPACE"
        backHref="/trust-center"
        backLabel={expansionCopy.text("Back to Trust Center")}
        heroChildren={heroChildren}
        relatedLinks={relatedLinks}
      >
        {beforeArticles}
        {expansionCopy.locale === "de" ? <p data-assurance-original-article-note>{closureCopy.text("Veröffentlichter Originaltext auf Englisch. Inhalt und Versionshistorie bleiben unverändert.")}</p> : null}

        <div className="mb-6 flex items-center justify-between gap-3">
          <span className={LEGAL_META_CLASSES}>
            {/*
              "implementation-backed" was the phrase the path list justified
              itself with. The claim it made is real and is now made by the
              drift badge on each section, which is computed by re-checking
              those paths server-side rather than by printing them.
            */}{expansionCopy.text("Published for the active workspace")}</span>
          <button
            type="button"
            className="rounded-lg border border-[#DDE6F2] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#0F172A] hover:border-[#94A3B8] disabled:opacity-60"
            data-trust-center-page-refresh={anchor}
            onClick={() => void refresh()}
            disabled={busy}
          >
            {expansionCopy.text(busy ? "Loading…" : state.phase === "error" ? "Retry" : "Refresh")}
          </button>
        </div>

        {expansionCopy.text(state.phase === "loading" ? (
          <p data-trust-center-page-phase="loading" aria-live="polite">{expansionCopy.text("Loading articles…")}</p>
        ) : null)}

        {expansionCopy.text(state.phase === "error" ? (
          <div
            data-trust-center-page-phase="error"
            role="alert"
            className="rounded-lg border border-[rgba(185,28,28,0.20)] bg-[rgba(185,28,28,0.06)] px-4 py-3 text-[0.9rem] text-[#7f1d1d]"
          >
            {state.message}
          </div>
        ) : null)}

        {expansionCopy.text(state.phase === "degraded" ? (
          <div
            data-trust-center-page-phase="degraded"
            data-trust-center-page-reason={state.reason}
            className="grid gap-1.5 rounded-lg border border-[rgba(148,163,184,0.28)] bg-[rgba(148,163,184,0.10)] px-4 py-3 text-[0.9rem] text-[#334155]"
          >
            {/*
              The prose above already says what happened in the reader's terms.
              The raw reason is an internal enum — `DB_UNAVAILABLE`,
              `SCHEMA_NOT_READY` — and naming our database's state adds nothing
              a customer can use. It stays on `data-trust-center-page-reason`
              for support and for the tests that assert the phase.
            */}
            <div>{expansionCopy.text(degradedMessage(state.reason))}</div>
          </div>
        ) : null)}

        {expansionCopy.text(state.phase === "empty" ? (
          <p data-trust-center-page-phase="empty">{expansionCopy.text("This Trust Center section is not published for the active workspace yet.")}</p>
        ) : null)}

        {state.phase === "loaded"
          ? articles.map((a) => (
              <section
                key={a.id}
                data-trust-center-page-section={a.section}
                data-trust-article-state={a.state}
                data-trust-article-version={a.version}
              >
                <h2 id={a.section}>{a.title}</h2>
                <div className={`-mt-2 mb-4 ${LEGAL_META_CLASSES}`}>
                  {/*
                    The section slug is an internal identifier and led the line
                    with a monospaced token that meant nothing to a reader. It
                    is still the heading's anchor id and the data attribute, so
                    deep links and tests are unaffected.
                  */}{expansionCopy.text("Version ")}{a.version}{expansionCopy.text(" · ")}{expansionCopy.text(identifierLabel(a.state))}
                  {expansionCopy.text(a.driftState ? <DriftBadge state={a.driftState} /> : null)}
                </div>
                <p>
                  <strong>{a.summary}</strong>
                </p>
                <div lang="en" dir="ltr"><BodyParagraphs body={a.body} /></div>
                <ArticleVersionHistory articleId={a.id} title={a.title} />
                {/*
                  The repository paths that used to be listed here are still
                  declared on the article and still checked; see this file's
                  header. What the reader gets instead is the RESULT of that
                  check, in the drift badge above — which is the part that
                  actually tells them whether the statement is current.

                  Nothing is rendered in this slot, so there is no empty
                  container or orphaned separator left behind: the section ends
                  at its body and the rule below closes it, exactly as a
                  section with no references always did.
                */}
                <hr />
              </section>
            ))
          : null}
      </LegalDocumentShell>
    </div>
  );
}
