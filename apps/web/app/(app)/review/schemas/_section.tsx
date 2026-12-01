"use client";

/**
 * PROOVRA Phase 2A — Coding Schemas admin surface.
 *
 * Workspace-anchored list of coding schemas ("templates"), the default
 * template install, and (coding templates, 2026-12-01) custom template
 * authoring: New template → draft editor → Validate / Save draft → Publish;
 * New version on a published template creates a draft copy; Archive with
 * confirmation.
 *
 *   GET  /v1/coding/schemas?teamId=                   the list (review.code)
 *   POST /v1/coding/schemas/seed-defaults?teamId=     install / install again / complete
 *   POST /v1/coding/schemas?teamId=                   new template | { fromSchemaId }
 *   PATCH /v1/coding/schemas/:id?teamId=              edit a draft (expectedUpdatedAt)
 *   POST /v1/coding/schemas/:id/publish?teamId=       publish a draft
 *   POST /v1/coding/schemas/:id/archive?teamId=       archive a version
 *
 * Every write needs `review.schema.author` (a workspace OWNER) on a Team
 * plan. Whether the caller may write comes from the server's reviewer
 * projection (GET /v1/reviewer/workspace capabilities), never from a role
 * string here; without it every write control is disabled with the reason,
 * never offered and then refused. A failed or refused list read is stated,
 * never shown as "no schemas". Published versions are immutable and archived
 * versions are never rewritten; reviews keep the version they are bound to.
 */

import { PLAN_REFUSAL_COPY, isPlanRefusal } from "../../../../lib/feedback/plan-refusal";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { safeReturnPath } from "../../../../lib/navigation/safe-return-path";

import { CODING_SCHEMA_DEFAULT_SLUGS, identifierLabel, type ReviewerCapability } from "@proovra/shared";

import { OperationalEmptyState } from "../../../../components/operational";
import { apiFetch } from "../../../../lib/api";
import { toSafeUserError } from "../../../../lib/feedback/toSafeUserError";
import { useActiveSpaceId } from "../../../../lib/platform-context";
import {
  fetchReviewerWorkspace,
  seedDefaultSchemas,
  type CodingSchemaRow,
} from "../../../../lib/reviewer-workspace/reviewer-api";
import { createCodingTemplateVersion } from "../../../../lib/reviewer-workspace/coding-schema-api";
import { CanonicalActionButton } from "../../../../components/external-review/CanonicalActionButton";
import { AppStatusText } from "../../../../components/app-primitives/AppStatusText";
import { useConfirmAction } from "../../../../components/ui/ConfirmActionModal";
import { CodingTemplateEditor, templateRefusalText, type EditorTarget } from "./_template-editor";

/** The visible "why Install default templates is unavailable" note. */
const SEED_REASON_ID = "coding-seed-defaults-reason";

type ListState =
  | { kind: "loading" }
  | { kind: "ready"; rows: CodingSchemaRow[] }
  /** `refused`: a plan or permission refusal; trying again cannot help, so no Retry. */
  | { kind: "failed"; message: string; refused?: boolean };

type CapabilityState =
  | { kind: "loading" }
  | { kind: "ready"; capabilities: ReadonlyArray<ReviewerCapability> }
  | { kind: "failed" };

/**
 * Review settings → Coding schemas (stage D, T-079). `/review/schemas`
 * redirects to `/review/settings?section=schemas`; the settings page offers
 * this section only where `workspace.coding_schemas` opens for the actor.
 */
export function CodingSchemasSection() {
  const teamId = useActiveSpaceId();
  // Keyed by workspace so nothing from the previous workspace survives a switch.
  if (!teamId) {
    return (
      <p role="status" className="app-field-help" data-workspace-loading>Loading workspace…</p>
    );
  }
  return <SchemasWorkspace key={teamId} teamId={teamId} />;
}

const DEFAULT_SLUGS: ReadonlySet<string> = new Set(CODING_SCHEMA_DEFAULT_SLUGS);
function isDefaultSlug(slug: string): boolean {
  return DEFAULT_SLUGS.has(slug);
}

/** The one sentence for a caller who is not a schema author. */
export const NOT_AUTHOR_REASON = "Only a workspace owner can install, create or change templates.";

/** Closure follow-up (2026-11-30): what an install did, in plain words. */
export function installedSummary(res: {
  created: number;
  restored?: number;
  completed?: number;
  incomplete?: number;
  authorDrafts?: number;
  failed: number;
}): string {
  const restored = res.restored ?? 0;
  const completed = res.completed ?? 0;
  const incomplete = res.incomplete ?? 0;
  const authorDrafts = res.authorDrafts ?? 0;
  const parts: string[] = [];
  if (res.created > 0) parts.push(`${res.created} default template${res.created === 1 ? "" : "s"} installed`);
  if (restored > 0) parts.push(`${restored} installed again as a new published version`);
  if (completed > 0) parts.push(`${completed} unfinished install${completed === 1 ? "" : "s"} completed by publishing the draft version`);
  if (incomplete > 0) parts.push(`${incomplete} draft version${incomplete === 1 ? " needs" : "s need"} completing in the editor before it can be published`);
  if (authorDrafts > 0) parts.push(`${authorDrafts} default template${authorDrafts === 1 ? " has a draft version" : "s have a draft version"} being edited, left for its author to publish from Edit draft`);
  if (res.failed > 0) parts.push(`${res.failed} could not be installed; try again`);
  return parts.length > 0 ? `${parts.join("; ")}.` : "Nothing needed installing: every default template is already here.";
}

function statusOf(err: unknown): number {
  const s = (err as { statusCode?: unknown } | null)?.statusCode;
  return typeof s === "number" ? s : 0;
}
function codeOf(err: unknown): string {
  const c = (err as { code?: unknown } | null)?.code;
  return typeof c === "string" ? c : "";
}

function statusText(status: string): string {
  return status === "ARCHIVED" ? "Archived version" : identifierLabel(status);
}

function SchemasWorkspace({ teamId }: { teamId: string }) {
  const { confirm } = useConfirmAction();
  // Closure 2026-11-29 (UX-04) — "Set up coding schemas" on a review sends the
  // user here with returnTo; only a review page is accepted as the way back.
  const searchParams = useSearchParams();
  const rawReturn = searchParams?.get("returnTo") ?? null;
  const safeBack = rawReturn ? safeReturnPath(rawReturn, "") : "";
  const returnTo = safeBack.startsWith("/reviewer-ops/") ? safeBack : null;
  const [list, setList] = useState<ListState>({ kind: "loading" });
  const [caps, setCaps] = useState<CapabilityState>({ kind: "loading" });
  const [seeding, setSeeding] = useState(false);
  const [archivingId, setArchivingId] = useState<string | null>(null);
  const [installingSlug, setInstallingSlug] = useState<string | null>(null);
  const [copyingId, setCopyingId] = useState<string | null>(null);
  const [editor, setEditor] = useState<EditorTarget | null>(null);
  const [banner, setBanner] = useState<{
    tone: "success" | "degraded" | "error";
    text: string;
  } | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const listUrl = `/v1/coding/schemas?teamId=${encodeURIComponent(teamId)}`;

  const refresh = useCallback(async (): Promise<CodingSchemaRow[] | null> => {
    try {
      const res = await apiFetch(listUrl, { method: "GET" });
      const rows = (res?.schemas ?? []) as CodingSchemaRow[];
      if (alive.current) setList({ kind: "ready", rows });
      return rows;
    } catch (err) {
      if (alive.current) {
        setList({
          kind: "failed",
          refused: isPlanRefusal(err) || statusOf(err) === 403,
          message: isPlanRefusal(err)
            ? PLAN_REFUSAL_COPY
            : statusOf(err) === 403
              ? "You do not have access to coding schemas in this workspace."
              : toSafeUserError(err, {
                  message: "Schema list could not be loaded. Try again or verify workspace access.",
                }).message,
        });
      }
      return null;
    }
  }, [listUrl]);

  useEffect(() => {
    void refresh();
    fetchReviewerWorkspace(teamId)
      .then((ws) => {
        if (!alive.current) return;
        setCaps(ws ? { kind: "ready", capabilities: ws.capabilities } : { kind: "failed" });
      })
      .catch(() => {
        if (alive.current) setCaps({ kind: "failed" });
      });
  }, [refresh, teamId]);

  const canAuthor = caps.kind === "ready" && caps.capabilities.includes("review.schema.author");
  const authorReason =
    caps.kind === "loading"
      ? "Checking your reviewer permissions…"
      : caps.kind === "failed"
        ? "Your reviewer permissions could not be loaded. Refresh the page to try again."
        : !canAuthor
          ? NOT_AUTHOR_REASON
          : undefined;

  const onSeed = useCallback(async () => {
    if (!canAuthor) return;
    setSeeding(true);
    try {
      const res = await seedDefaultSchemas(teamId);
      if (res.degraded || res.reason === "SCHEMA_NOT_READY") {
        setBanner({
          tone: "degraded",
          text: "Schema seed is degraded: reviewer-workspace schema columns are not ready in this environment yet. No success state is being claimed.",
        });
      } else {
        setBanner({
          tone: (res.failed ?? 0) > 0 ? "error" : "success",
          text: installedSummary(res as Parameters<typeof installedSummary>[0]),
        });
      }
      await refresh();
    } catch (err) {
      setBanner({
        tone: "error",
        // PRO-R2-14 — a plan refusal is said as such.
        text: isPlanRefusal(err)
          ? PLAN_REFUSAL_COPY
          : statusOf(err) === 403
            ? NOT_AUTHOR_REASON
            : "The default templates could not be installed. Nothing was changed; try again.",
      });
    } finally {
      if (alive.current) setSeeding(false);
    }
  }, [canAuthor, refresh, teamId]);

  // Closure follow-up (2026-11-30) — one archived default template, installed
  // again on purpose: a NEW published version. The archived version is not
  // unarchived or changed, and reviews coded with it keep it. Also used for
  // "Complete install" (an unfinished DRAFT default is published).
  const onInstallAgain = useCallback(
    async (schema: CodingSchemaRow, mode: "again" | "complete") => {
      if (installingSlug || seeding || !canAuthor) return;
      const ok = await confirm(
        mode === "again"
          ? {
              title: `Install "${schema.label}" again?`,
              description: `This installs a new version of the default template, published and ready to choose on a review. Version ${schema.version} stays archived, and reviews already coded with it keep that version.`,
              confirmLabel: "Install again",
            }
          : {
              title: `Complete the install of "${schema.label}"?`,
              description: `An earlier install stopped before publishing. This publishes draft version ${schema.version} so it can be chosen on a review. A published version cannot be changed afterwards.`,
              confirmLabel: "Complete install",
            },
      );
      if (!ok || !alive.current) return;
      setInstallingSlug(schema.slug);
      setBanner(null);
      try {
        const res = await seedDefaultSchemas(teamId, [schema.slug]);
        if (!alive.current) return;
        const rows = await refresh();
        if (!alive.current) return;
        const live = rows?.find((r) => r.slug === schema.slug && r.status === "PUBLISHED");
        const did = (res.restored ?? 0) + (res.completed ?? 0) + (res.created ?? 0);
        setBanner(
          live && did > 0
            ? { tone: "success", text: `"${schema.label}" is published as version ${live.version} and can be chosen on a review.` }
            : live
              ? {
                  // A concurrent request (another tab or person) got there first.
                  tone: "success",
                  text: `"${schema.label}" was already published as version ${live.version}; nothing more was installed.`,
                }
              : {
                  tone: "error",
                  text: (res.incomplete ?? 0) > 0
                    ? `"${schema.label}" has a draft version that is not complete. Open it with Edit draft, fix it and publish it.`
                    : (res.authorDrafts ?? 0) > 0
                      ? `"${schema.label}" has a draft version being edited, so nothing was installed. Open it with Edit draft and publish it from there.`
                    : (res.failed ?? 0) > 0
                      ? `"${schema.label}" could not be installed. Nothing was changed; try again.`
                      : "The install was sent, but the list does not show a published version yet. Refresh before acting on it.",
                },
        );
      } catch (err) {
        if (!alive.current) return;
        setBanner({
          tone: "error",
          text: isPlanRefusal(err)
            ? PLAN_REFUSAL_COPY
            : statusOf(err) === 403
              ? NOT_AUTHOR_REASON
              : `"${schema.label}" could not be installed. Nothing was changed; try again.`,
        });
      } finally {
        if (alive.current) setInstallingSlug(null);
      }
    },
    [canAuthor, confirm, installingSlug, refresh, seeding, teamId],
  );

  const onNewVersion = useCallback(
    async (schema: CodingSchemaRow) => {
      if (copyingId || !canAuthor) return;
      setCopyingId(schema.id);
      setBanner(null);
      try {
        const draft = await createCodingTemplateVersion(teamId, schema.id);
        if (!alive.current) return;
        await refresh();
        if (!alive.current) return;
        setEditor({
          kind: "draft",
          schemaId: draft.id,
          notice: `Version ${draft.version} is a draft copy of version ${schema.version}. Version ${schema.version} is unchanged until you publish this one.`,
        });
      } catch (err) {
        if (!alive.current) return;
        const draftId = (err as { details?: { draftSchemaId?: unknown } } | null)?.details?.draftSchemaId;
        if (codeOf(err) === "CODING_SCHEMA_DRAFT_EXISTS" && typeof draftId === "string") {
          // Another tab or author started it: open that draft rather than a second one.
          await refresh();
          if (!alive.current) return;
          setEditor({ kind: "draft", schemaId: draftId, notice: "This template already had a draft version, opened here." });
          return;
        }
        setBanner({ tone: "error", text: templateRefusalText(err) });
      } finally {
        if (alive.current) setCopyingId(null);
      }
    },
    [canAuthor, copyingId, refresh, teamId],
  );

  const onArchive = useCallback(
    async (schema: CodingSchemaRow) => {
      if (archivingId || !canAuthor || schema.status === "ARCHIVED") return;
      setArchivingId(schema.id);
      setBanner(null);
      try {
        const ok = await confirm({
          title:
            schema.status === "DRAFT"
              ? `Archive draft version ${schema.version} of "${schema.label}"?`
              : `Archive the schema "${schema.label}"?`,
          description:
            schema.status === "DRAFT"
              ? "The draft is kept as an archived version and can no longer be edited or published."
              : "It can no longer be bound to a review workflow. Workflows already bound to it and every value already coded against it are kept.",
          confirmLabel: "Archive schema",
          tone: "danger",
        });
        if (!ok || !alive.current) return;
        let boundOpenReviews = 0;
        try {
          const res = await apiFetch(
            `/v1/coding/schemas/${encodeURIComponent(schema.id)}/archive?teamId=${encodeURIComponent(teamId)}`,
            { method: "POST", body: "{}" },
          );
          boundOpenReviews = typeof res?.boundOpenReviews === "number" ? res.boundOpenReviews : 0;
        } catch (err) {
          if (!alive.current) return;
          const status = statusOf(err);
          setBanner({
            tone: "error",
            text: isPlanRefusal(err)
              ? PLAN_REFUSAL_COPY
              : status === 403
                ? NOT_AUTHOR_REASON
                : codeOf(err) === "CODING_SCHEMA_ALREADY_ARCHIVED"
                  ? "This version was already archived. The list has been refreshed."
                  : status === 409 || status === 404
                    ? "This schema no longer exists in this workspace. The list has been refreshed."
                    : toSafeUserError(err, {
                        message: "The schema could not be archived. Nothing was changed.",
                      }).message,
          });
          if (status === 409 || status === 404) await refresh();
          return;
        }
        const rows = await refresh();
        if (!alive.current) return;
        const reread = rows?.find((r) => r.id === schema.id);
        setBanner(
          reread?.status === "ARCHIVED"
            ? {
                tone: "success",
                text: `Schema "${schema.label}" archived. The saved list shows it as archived.${
                  boundOpenReviews > 0
                    ? ` ${boundOpenReviews} open review${boundOpenReviews === 1 ? " still uses" : "s still use"} this version and keep${boundOpenReviews === 1 ? "s" : ""} it.`
                    : ""
                }`,
              }
            : {
                tone: "error",
                text: rows
                  ? "The archive request was sent, but the saved list does not show the schema as archived yet. Refresh before acting on it."
                  : "The archive request was sent, but the schema list could not be reloaded to confirm it. Refresh before acting on it.",
              },
        );
      } finally {
        if (alive.current) setArchivingId(null);
      }
    },
    [archivingId, canAuthor, confirm, refresh, teamId],
  );

  const rows = list.kind === "ready" ? list.rows : [];
  const publishedOf = (slug: string) => rows.some((r) => r.slug === slug && r.status === "PUBLISHED");
  const draftOf = (slug: string) => rows.find((r) => r.slug === slug && r.status === "DRAFT") ?? null;
  // T-134 (audit PRD-08) — seeding installs only the built-in schemas this
  // workspace does not hold (archived ones count as held). With all six
  // present it would change nothing, so it is not offered as an action.
  const missingDefaults =
    list.kind === "ready"
      ? CODING_SCHEMA_DEFAULT_SLUGS.filter((slug) => !rows.some((r) => r.slug === slug)).length
      : null;
  // Coding templates (2026-12-01) — a default left as a DRAFT by an install
  // that stopped before publishing: installing publishes that draft. Review
  // L-1: only the server's `interruptedInstall` marks one; an author's draft
  // of a default (a "New version", or an install draft edited since) is never
  // published by install and is not counted. Counted here so the button and
  // the server agree.
  const isUnfinishedInstall = (s: CodingSchemaRow) =>
    s.status === "DRAFT" && s.interruptedInstall === true && isDefaultSlug(s.slug) && !publishedOf(s.slug);
  const unfinishedDefaults =
    list.kind === "ready"
      ? CODING_SCHEMA_DEFAULT_SLUGS.filter((slug) => {
          const d = draftOf(slug);
          return d !== null && isUnfinishedInstall(d);
        }).length
      : 0;
  // Closure follow-up (2026-11-30, production): with NO published schema there
  // is nothing to bind, and archived defaults are no way forward. Installing
  // then creates a NEW published version of each archived default (the server
  // applies the same rule); archived versions stay as they are. With any
  // published schema, T-134 above is unchanged, and one archived default is
  // installed again only from its own row ("Install again").
  const nothingPublished = list.kind === "ready" && !rows.some((r) => r.status === "PUBLISHED");
  const againDefaults = nothingPublished
    ? CODING_SCHEMA_DEFAULT_SLUGS.filter((slug) => rows.some((r) => r.slug === slug) && draftOf(slug) === null).length
    : 0;
  const seedReason =
    missingDefaults === null
      ? "Loading the schemas in this workspace…"
      : authorReason
        ? authorReason
        : missingDefaults === 0 && againDefaults === 0 && unfinishedDefaults === 0
          ? rows.some((r) => r.status === "ARCHIVED" && isDefaultSlug(r.slug))
            ? "Every default template is installed. To use an archived one again, choose Install again on its row."
            : "Every default template is installed."
          : null;
  // The author note below already says why someone who cannot author is
  // refused; any other reason is shown beside the button as visible text.
  const authorNoteShown = caps.kind === "ready" && !canAuthor;
  const seedReasonVisible = seedReason !== null && !(authorNoteShown && seedReason === authorReason) && !seeding;
  const completing =
    unfinishedDefaults > 0
      ? ` It also completes ${unfinishedDefaults} unfinished install${unfinishedDefaults === 1 ? "" : "s"} by publishing the draft version.`
      : "";
  const seedPlan =
    missingDefaults === null || seedReason !== null
      ? null
      : againDefaults > 0
        ? missingDefaults > 0
          ? `Installs ${missingDefaults} template${missingDefaults === 1 ? "" : "s"} and a new published version of the ${againDefaults} archived one${againDefaults === 1 ? "" : "s"}. Archived versions, and reviews coded with them, stay as they are.${completing}`
          : `Nothing here is published. Installing creates a new published version of the ${againDefaults} archived template${againDefaults === 1 ? "" : "s"}. Archived versions, and reviews coded with them, stay as they are.${completing}`
        : missingDefaults === CODING_SCHEMA_DEFAULT_SLUGS.length
          ? `Installs the ${missingDefaults} default templates, published and ready to choose on a review.${completing}`
          : missingDefaults > 0
            ? `Installs the ${missingDefaults} default template${missingDefaults === 1 ? "" : "s"} not yet in this workspace.${completing}`
            : `Completes ${unfinishedDefaults} unfinished install${unfinishedDefaults === 1 ? "" : "s"} by publishing the draft version.`;

  const onEditorChanged = useCallback(
    async (message: string | null) => {
      await refresh();
      if (message && alive.current) setBanner({ tone: "success", text: message });
    },
    [refresh],
  );

  return (
    <div className="review-monitoring-section" data-coding-schemas-page>
      {returnTo ? (
        <p className="app-field-help" data-coding-schemas-return style={{ margin: 0 }}>
          Install the default templates below, then go{" "}
          <Link href={returnTo} className="app-ghost-action" data-coding-schemas-return-link>
            back to the review
          </Link>{" "}
          and choose one there.
        </p>
      ) : null}
      <div className="review-toolbar review-monitoring-section__head">
        <p className="app-field-help" style={{ margin: 0 }}>Structured review templates. Reviewers code against published schemas; legacy free-form notes remain available under the generic schema.</p>
        <span className="review-toolbar__spacer" />
        <CanonicalActionButton
          variant="secondary"
          onClick={() => {
            setBanner(null);
            setEditor({ kind: "new" });
          }}
          disabled={Boolean(authorReason) || editor !== null}
          disabledReason={authorReason ?? (editor !== null ? "Close the open editor first." : undefined)}
          data-coding-template-new
        >
          New template
        </CanonicalActionButton>
        <CanonicalActionButton
          variant="primary"
          onClick={onSeed}
          busy={seeding}
          disabled={seedReason !== null}
          disabledReason={seedReason ?? undefined}
          disabledReasonId={seedReasonVisible ? SEED_REASON_ID : undefined}
          data-coding-seed-defaults
        >
          {seeding ? "Installing…" : "Install default templates"}
        </CanonicalActionButton>
      </div>
      {caps.kind === "ready" && !canAuthor ? (
        <p className="app-field-help" data-coding-schemas-author-note style={{ margin: 0 }}>
          {`${NOT_AUTHOR_REASON} You can see them here, and published ones can be chosen on a review.`}
        </p>
      ) : null}
      {seedReasonVisible ? (
        // Layout fix 9 (2026-12-01): why Install is unavailable is visible
        // text under the toolbar, not only a hover title.
        <p id={SEED_REASON_ID} className="app-field-help" data-coding-seed-reason style={{ margin: 0 }}>
          {seedReason}
        </p>
      ) : null}
      {seedPlan ? (
        <p className="app-field-help" data-coding-seed-plan style={{ margin: 0 }}>
          {seedPlan}
        </p>
      ) : null}
      {banner ? (
        <section className="app-panel" data-coding-seed-banner data-banner-tone={banner.tone}>
          <div className="app-panel__body">
            <p
              role={banner.tone === "error" ? "alert" : "status"}
              className={banner.tone === "error" ? "app-field-error" : undefined}
              style={{ margin: 0 }}
            >
              {banner.text}
            </p>
          </div>
        </section>
      ) : null}

      {editor ? (
        <CodingTemplateEditor
          key={editor.kind === "new" ? "new" : editor.schemaId}
          teamId={teamId}
          target={editor}
          onClose={() => setEditor(null)}
          onChanged={onEditorChanged}
        />
      ) : null}

      <section className="app-panel">
        <div className="app-panel__head">
          <h2 className="app-panel__title">Workspace-scoped schemas</h2>
        </div>
        <div className="app-panel__body app-field-help" style={{ display: "grid", gap: 4, margin: 0 }}>
          <span>
            {list.kind === "ready"
              ? `${rows.length} visible in this workspace.`
              : list.kind === "loading"
                ? "Loading schemas…"
                : "Schema count unavailable."}
          </span>
          <span>
            Coding fields appear on a review&apos;s page once that review is bound to
            one of these schemas. Bind a schema from the review&apos;s page. Coded values
            record the reviewer&apos;s assessment; they do not decide the review.
          </span>
        </div>
      </section>

      {list.kind === "failed" ? (
        <section className="app-panel" data-coding-schemas-error>
          <div className="app-panel__body" style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
            <p role="alert" className="app-field-error" style={{ margin: 0, flex: "1 1 220px", minWidth: 0 }}>{list.message}</p>
            {list.refused ? null : (
              <CanonicalActionButton variant="secondary" onClick={() => void refresh()} data-coding-schemas-retry>
                Retry
              </CanonicalActionButton>
            )}
          </div>
        </section>
      ) : list.kind === "loading" ? (
        <p role="status" className="app-field-help" data-coding-schemas-loading>Loading schemas…</p>
      ) : rows.length === 0 ? (
              <div data-coding-schemas-empty>
                <OperationalEmptyState
                  kicker="Coding schemas"
                  title="No coding schemas are available in this workspace yet."
                  reason={
                    canAuthor
                      ? "Reviewer coding appears when a workflow is bound to a published schema. Install the default templates or create a new template."
                      : "Reviewer coding appears when a workflow is bound to a published schema. A workspace owner can install the default templates or create one."
                  }
                  actions={[
                    { label: "Open Reviewer Workspace", href: "/review/workspace" },
                    { label: "Open evidence workflows", href: "/evidence" },
                  ]}
                  emptyStateCode="coding_schemas_empty"
                />
              </div>
      ) : (
        // TEAM-UI-SPEC §4 — the shared responsive cutover (`.app-table[data-responsive]`):
        // each schema collapses to a labelled card at ≤ 720 px, nothing clips at 320 px.
        <div data-coding-schemas-table-wrap className="app-table-surface app-table-surface--scroll">
          <table className="app-table" data-responsive="" aria-label="Coding schemas">
            <thead>
              <tr>
                <th scope="col">Label</th>
                <th scope="col">Category</th>
                <th scope="col">Version</th>
                <th scope="col">Status</th>
                <th scope="col" style={{ textAlign: "right" }}>Fields</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => {
                const reason =
                  authorReason ??
                  (archivingId && archivingId !== s.id ? "Another schema is being archived." : undefined);
                const draft = draftOf(s.slug);
                const unfinishedDefault = isUnfinishedInstall(s);
                const newestVersion = !rows.some((r) => r.slug === s.slug && r.version > s.version);
                const offerNewVersion =
                  s.status === "PUBLISHED" ||
                  (s.status === "ARCHIVED" && !isDefaultSlug(s.slug) && newestVersion && !publishedOf(s.slug) && draft === null);
                const newVersionReason =
                  authorReason ??
                  (draft ? `Version ${draft.version} is already a draft. Edit that draft.` : editor ? "Close the open editor first." : undefined);
                return (
                  <tr key={s.id}>
                    <td data-label="Label">
                      <div data-coding-schema-row={s.id} className="app-table__identity">
                        <span className="app-table__primary">{s.label}</span>
                        <span className="app-table__muted">
                          <code data-identifier>{s.slug}</code>
                        </span>
                      </div>
                    </td>
                    <td data-label="Category">{identifierLabel(s.category)}</td>
                    <td data-label="Version" style={{ whiteSpace: "nowrap" }}>{`v${s.version}`}</td>
                    <td data-label="Status">
                      <AppStatusText tone={s.status === "ARCHIVED" ? "slate" : s.status === "PUBLISHED" ? "green" : "amber"}>
                        {statusText(s.status)}
                      </AppStatusText>
                    </td>
                    <td data-label="Fields" style={{ textAlign: "right" }}>
                      {(s as unknown as { _count?: { fields: number } })._count?.fields ?? "—"}
                    </td>
                    <td data-label="">
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                        {s.status === "DRAFT" ? (
                          <CanonicalActionButton
                            variant="secondary"
                            disabled={Boolean(authorReason) || editor !== null}
                            disabledReason={authorReason ?? (editor !== null ? "Close the open editor first." : undefined)}
                            aria-label={`Edit draft of ${s.label}`}
                            onClick={() => {
                              setBanner(null);
                              setEditor({ kind: "draft", schemaId: s.id });
                            }}
                            data-coding-schema-edit={s.id}
                          >
                            Edit draft
                          </CanonicalActionButton>
                        ) : null}
                        {unfinishedDefault ? (
                          <CanonicalActionButton
                            variant="secondary"
                            busy={installingSlug === s.slug}
                            disabled={Boolean(authorReason) || seeding || (installingSlug !== null && installingSlug !== s.slug)}
                            disabledReason={authorReason}
                            aria-label={`Complete the install of ${s.label}`}
                            onClick={() => void onInstallAgain(s, "complete")}
                            data-coding-schema-complete={s.slug}
                          >
                            Complete install
                          </CanonicalActionButton>
                        ) : null}
                        {offerNewVersion ? (
                          <CanonicalActionButton
                            variant="secondary"
                            busy={copyingId === s.id}
                            disabled={Boolean(newVersionReason) || copyingId !== null}
                            disabledReason={newVersionReason}
                            aria-label={`New version of ${s.label}`}
                            onClick={() => void onNewVersion(s)}
                            data-coding-schema-new-version={s.id}
                          >
                            New version
                          </CanonicalActionButton>
                        ) : null}
                        {/* TEAM-UI-SPEC §1 — Archive is irreversible: a
                            `--danger` entry point that opens the danger confirm. */}
                        {/* T-134 — an archived schema offers no Archive. */}
                        {s.status === "ARCHIVED" ? (
                          isDefaultSlug(s.slug) && !publishedOf(s.slug) && newestVersion ? (
                            <CanonicalActionButton
                              variant="secondary"
                              busy={installingSlug === s.slug}
                              disabled={!canAuthor || seeding || (installingSlug !== null && installingSlug !== s.slug)}
                              disabledReason={authorReason}
                              aria-label={`Install ${s.label} again`}
                              onClick={() => void onInstallAgain(s, "again")}
                              data-coding-schema-install-again={s.slug}
                            >
                              Install again
                            </CanonicalActionButton>
                          ) : (
                            <span className="app-table__muted" data-coding-schema-archived={s.id}>
                              Archived
                            </span>
                          )
                        ) : (
                          <CanonicalActionButton
                            variant="danger-entry"
                            busy={archivingId === s.id}
                            disabled={Boolean(reason)}
                            disabledReason={reason}
                            aria-label={`Archive ${s.label}`}
                            onClick={() => void onArchive(s)}
                            data-coding-schema-archive={s.id}
                          >
                            Archive
                          </CanonicalActionButton>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
