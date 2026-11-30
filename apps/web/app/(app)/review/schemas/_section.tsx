"use client";

/**
 * PROOVRA Phase 2A — Coding Schemas admin surface.
 *
 * Workspace-anchored list of coding schemas with seed-defaults action.
 * Detail editing + new-schema authoring are linked from here; the
 * primary surface focuses on quick discovery + the one-click default
 * seed so reviewers can be productive within seconds of opening the
 * workspace.
 *
 * Batch J — schema authors can retire a schema:
 *   POST /v1/coding/schemas/:id/archive?teamId=  (review.schema.author)
 * An archived schema can no longer be bound to a review; values already
 * coded against it are kept. Whether the caller may archive comes from the
 * server's reviewer projection (GET /v1/reviewer/workspace capabilities),
 * never from a role string here. A failed or refused list read is stated,
 * never shown as "no schemas".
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
import { CanonicalActionButton } from "../../../../components/external-review/CanonicalActionButton";
import { AppStatusText } from "../../../../components/app-primitives/AppStatusText";
import { useConfirmAction } from "../../../../components/ui/ConfirmActionModal";

type ListState =
  | { kind: "loading" }
  | { kind: "ready"; rows: CodingSchemaRow[] }
  | { kind: "failed"; message: string };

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

/** Closure follow-up (2026-11-30): what an install did, in plain words. */
export function installedSummary(res: { created: number; restored?: number; failed: number }): string {
  const restored = res.restored ?? 0;
  const parts: string[] = [];
  if (res.created > 0) parts.push(`${res.created} default template${res.created === 1 ? "" : "s"} installed`);
  if (restored > 0) parts.push(`${restored} installed again as a new published version`);
  if (res.failed > 0) parts.push(`${res.failed} could not be installed; try again`);
  return parts.length > 0 ? `${parts.join("; ")}.` : "Nothing needed installing: every default template is already here.";
}

function statusOf(err: unknown): number {
  const s = (err as { statusCode?: unknown } | null)?.statusCode;
  return typeof s === "number" ? s : 0;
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
          message:
            statusOf(err) === 403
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
          ? "Only schema authors in this workspace can archive a schema."
          : undefined;

  const onSeed = useCallback(async () => {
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
          tone: "success",
          text: installedSummary(res),
        });
      }
      await refresh();
    } catch (err) {
      setBanner({
        tone: "error",
        // PRO-R2-14 — a plan refusal is said as such.
        text: isPlanRefusal(err)
          ? PLAN_REFUSAL_COPY
          : "Schema seed could not be completed. Retry after checking reviewer schema permissions.",
      });
    } finally {
      if (alive.current) setSeeding(false);
    }
  }, [refresh, teamId]);

  // Closure follow-up (2026-11-30) — one archived default template, installed
  // again on purpose: a NEW published version. The archived version is not
  // unarchived or changed, and reviews coded with it keep it.
  const onInstallAgain = useCallback(
    async (schema: CodingSchemaRow) => {
      if (installingSlug || seeding || !canAuthor) return;
      const ok = await confirm({
        title: `Install "${schema.label}" again?`,
        description: `This installs a new version of the default template, published and ready to choose on a review. Version ${schema.version} stays archived, and reviews already coded with it keep that version.`,
        confirmLabel: "Install again",
      });
      if (!ok || !alive.current) return;
      setInstallingSlug(schema.slug);
      setBanner(null);
      try {
        const res = await seedDefaultSchemas(teamId, [schema.slug]);
        if (!alive.current) return;
        const rows = await refresh();
        if (!alive.current) return;
        const live = rows?.find((r) => r.slug === schema.slug && r.status === "PUBLISHED");
        setBanner(
          live
            ? { tone: "success", text: `"${schema.label}" installed again as version ${live.version}. It is published and can be chosen on a review.` }
            : {
                tone: "error",
                text: (res.failed ?? 0) > 0
                  ? `"${schema.label}" could not be installed again. Nothing was changed; try again.`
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
              ? "Only schema authors in this workspace can install templates."
              : `"${schema.label}" could not be installed again. Nothing was changed; try again.`,
        });
      } finally {
        if (alive.current) setInstallingSlug(null);
      }
    },
    [canAuthor, confirm, installingSlug, refresh, seeding, teamId],
  );

  const onArchive = useCallback(
    async (schema: CodingSchemaRow) => {
      if (archivingId || !canAuthor || schema.status === "ARCHIVED") return;
      setArchivingId(schema.id);
      setBanner(null);
      try {
        const ok = await confirm({
          title: `Archive the schema "${schema.label}"?`,
          description:
            "It can no longer be bound to a review workflow. Workflows already bound to it and every value already coded against it are kept.",
          confirmLabel: "Archive schema",
          tone: "danger",
        });
        if (!ok || !alive.current) return;
        try {
          await apiFetch(
            `/v1/coding/schemas/${encodeURIComponent(schema.id)}/archive?teamId=${encodeURIComponent(teamId)}`,
            { method: "POST", body: "{}" },
          );
        } catch (err) {
          if (!alive.current) return;
          const status = statusOf(err);
          setBanner({
            tone: "error",
            text:
              status === 403
                ? "Only schema authors in this workspace can archive a schema."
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
                text: `Schema "${schema.label}" archived. The saved list shows it as archived.`,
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
  // T-134 (audit PRD-08) — seeding installs only the built-in schemas this
  // workspace does not hold (archived ones count as held). With all six
  // present it would change nothing, so it is not offered as an action.
  const missingDefaults =
    list.kind === "ready"
      ? CODING_SCHEMA_DEFAULT_SLUGS.filter((slug) => !rows.some((r) => r.slug === slug)).length
      : null;
  // Closure follow-up (2026-11-30, production): with NO published schema there
  // is nothing to bind, and archived defaults are no way forward. Installing
  // then creates a NEW published version of each archived default (the server
  // applies the same rule); archived versions stay as they are. With any
  // published schema, T-134 above is unchanged, and one archived default is
  // installed again only from its own row ("Install again").
  const nothingPublished = list.kind === "ready" && !rows.some((r) => r.status === "PUBLISHED");
  const againDefaults = nothingPublished
    ? CODING_SCHEMA_DEFAULT_SLUGS.filter((slug) => rows.some((r) => r.slug === slug)).length
    : 0;
  const seedReason =
    missingDefaults === null
      ? "Loading the schemas in this workspace…"
      : missingDefaults === 0 && againDefaults === 0
        ? rows.some((r) => r.status === "ARCHIVED" && isDefaultSlug(r.slug))
          ? "Every default template is installed. To use an archived one again, choose Install again on its row."
          : "Every default template is installed."
        : null;
  const seedPlan =
    missingDefaults === null || seedReason !== null
      ? null
      : againDefaults > 0
        ? missingDefaults > 0
          ? `Installs ${missingDefaults} template${missingDefaults === 1 ? "" : "s"} and a new published version of the ${againDefaults} archived one${againDefaults === 1 ? "" : "s"}. Archived versions, and reviews coded with them, stay as they are.`
          : `Nothing here is published. Installing creates a new published version of the ${againDefaults} archived template${againDefaults === 1 ? "" : "s"}. Archived versions, and reviews coded with them, stay as they are.`
        : missingDefaults === CODING_SCHEMA_DEFAULT_SLUGS.length
          ? `Installs the ${missingDefaults} default templates, published and ready to choose on a review.`
          : `Installs the ${missingDefaults} default template${missingDefaults === 1 ? "" : "s"} not yet in this workspace.`;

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
              variant="primary"
              onClick={onSeed}
              busy={seeding}
              disabled={seedReason !== null}
              disabledReason={seedReason ?? undefined}
              data-coding-seed-defaults
            >
              {seeding ? "Installing…" : "Install default templates"}
            </CanonicalActionButton>
      </div>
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
            one of these schemas. Bind a schema from the review&apos;s page.
          </span>
        </div>
      </section>

      {list.kind === "failed" ? (
        <section className="app-panel" data-coding-schemas-error>
          <div className="app-panel__body" style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
            <p role="alert" className="app-field-error" style={{ margin: 0, flex: "1 1 220px", minWidth: 0 }}>{list.message}</p>
            <CanonicalActionButton variant="secondary" onClick={() => void refresh()}>
              Retry
            </CanonicalActionButton>
          </div>
        </section>
      ) : list.kind === "loading" ? (
        <p role="status" className="app-field-help" data-coding-schemas-loading>Loading schemas…</p>
      ) : rows.length === 0 ? (
              <div data-coding-schemas-empty>
                <OperationalEmptyState
                  kicker="Coding schemas"
                  title="No coding schemas are available in this workspace yet."
                  reason="Reviewer coding appears when a workflow is bound to a published schema. Seed defaults installs the six built-in schemas when the workspace schema contract is ready."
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
                  archivingId && archivingId !== s.id
                      ? "Another schema is being archived."
                      : authorReason;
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
                        {identifierLabel(s.status)}
                      </AppStatusText>
                    </td>
                    <td data-label="Fields" style={{ textAlign: "right" }}>
                      {(s as unknown as { _count?: { fields: number } })._count?.fields ?? "—"}
                    </td>
                    <td data-label="">
                      {/* TEAM-UI-SPEC §1 — Archive is irreversible: a
                          `--danger` entry point that opens the danger confirm. */}
                      {/* T-134 — an archived schema offers no Archive. */}
                      {s.status === "ARCHIVED" ? (
                        isDefaultSlug(s.slug) &&
                        !rows.some((r) => r.slug === s.slug && r.status === "PUBLISHED") &&
                        !rows.some((r) => r.slug === s.slug && r.version > s.version) ? (
                          <CanonicalActionButton
                            variant="secondary"
                            busy={installingSlug === s.slug}
                            disabled={!canAuthor || seeding || (installingSlug !== null && installingSlug !== s.slug)}
                            disabledReason={!canAuthor ? "Only schema authors in this workspace can install templates." : undefined}
                            aria-label={`Install ${s.label} again`}
                            onClick={() => void onInstallAgain(s)}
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
