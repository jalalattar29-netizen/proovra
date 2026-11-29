"use client";
import { PLAN_REFUSAL_COPY, isPlanRefusal } from "../../../../lib/feedback/plan-refusal";
import { AppListbox } from "../../../../components/app-primitives/AppListbox";
import { formatUserDate } from "../../../../lib/date";
import { AppStatusText } from "../../../../components/app-primitives/AppStatusText";

/**
 * Phase P2 — Settings → Reviewer Criteria (management UI).
 * Human-authored, versioned, immutable-after-publish criteria catalog.
 * AI never creates or publishes criteria.
 */
import { useCallback, useEffect, useState } from "react";

import { apiFetch, isApiResponseError } from "../../../../lib/api";
import { useActiveWorkspaceId } from "../../../../lib/platform-context";

type CriterionRow = { key: string; title: string; required: boolean; reviewGuidance?: string };
type Version = {
  id: string; version: number; title: string; publishedAt: string | null;
  createdAt: string; criteria?: Array<{ key: string; title: string; required: boolean; order: number }>;
};
type CriteriaSet = {
  id: string; name: string; description: string | null; status: string;
  createdAt: string; updatedAt: string;
  versions: Version[];
};

/**
 * The reviewer criteria catalog. Rendered by `/settings/reviewer-criteria`
 * (Pro and above) and, where the Review hub opens, as Review settings →
 * Reviewer criteria (stage D, T-079). `embedded` drops the page title.
 */
export function ReviewerCriteriaPanel({ embedded = false }: { embedded?: boolean } = {}) {
  const teamId = useActiveWorkspaceId();
  const [sets, setSets] = useState<CriteriaSet[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [historyId, setHistoryId] = useState<string | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  // PRO-NAZ-01 (WS-ENT) — the server projects the write routes' own decision
  // (OWNER/ADMIN and the plan includes record-level review). An older API
  // that does not send it leaves authoring offered (the server decides).
  const [canManage, setCanManage] = useState<boolean>(true);
  const [manageBlockedBy, setManageBlockedBy] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!teamId) return;
    try {
      const res = (await apiFetch(`/v1/reviewer-criteria?teamId=${teamId}`)) as {
        sets: CriteriaSet[];
        canManage?: boolean;
        manageBlockedBy?: string | null;
      };
      setSets(res.sets);
      setCanManage(res.canManage !== false);
      setManageBlockedBy(res.canManage === false ? res.manageBlockedBy ?? "ROLE" : null);
      setError(null);
    } catch (err) {
      setError(isPlanRefusal(err) ? PLAN_REFUSAL_COPY : isApiResponseError(err) && err.statusCode === 403 ? "Your role in this workspace does not include reviewer criteria." : "The criteria catalog is unavailable right now.");
      setSets([]);
    }
  }, [teamId]);
  useEffect(() => { void load(); }, [load]);

  async function act(setId: string, op: "publish" | "duplicate" | "retire") {
    if (!teamId || busy) return;
    setBusy(true);
    try {
      await apiFetch(`/v1/reviewer-criteria/${setId}/${op}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ teamId }),
      });
      await load();
    } catch (err) {
      setError(
        isPlanRefusal(err)
          ? PLAN_REFUSAL_COPY
          : isApiResponseError(err) && err.statusCode === 403
          ? "Only workspace owners/admins can manage criteria."
          : isApiResponseError(err) && err.statusCode === 409
            ? "That action conflicts with the set's current state (e.g. a draft already exists, or the version is already published)."
            : `The ${op} action failed.`,
      );
    } finally {
      setBusy(false);
    }
  }

  if (!teamId) return <p role="status" className="app-field-help" data-workspace-loading>Loading workspace…</p>;
  return (
    <div style={embedded ? { maxWidth: 980 } : { padding: 24, maxWidth: 980 }} data-reviewer-criteria-panel>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        {embedded ? <h2 className="app-panel__title" style={{ margin: 0 }}>Reviewer criteria</h2> : <h1 style={{ margin: 0 }}>Reviewer Criteria</h1>}
        {canManage ? (
          <button className="app-primary-action" onClick={() => setShowCreate((v) => !v)}>
            {showCreate ? "Close" : "New criteria set"}
          </button>
        ) : null}
      </div>
      {!canManage ? (
        <p className="app-alert" role="note" data-testid="reviewer-criteria-read-only">
          {manageBlockedBy === "PLAN_NOT_INCLUDED"
            ? "Authoring reviewer criteria is part of the Pro plan and above. Criteria already published stay readable."
            : "You can read these criteria. Workspace owners and admins author, publish and retire them."}
        </p>
      ) : null}
      <p style={{ opacity: 0.75, fontSize: 14 }}>
        Human-authored, versioned criteria that guide reviewers. Published versions are
        immutable; the Reviewer Copilot may explain criteria but never authors, edits,
        or publishes them.
      </p>
      {error ? <div className="app-alert app-alert--warn" role="alert">{error}</div> : null}
      {showCreate && canManage ? <CreateForm teamId={teamId} onCreated={() => { setShowCreate(false); void load(); }} /> : null}

      {sets === null ? <p style={{ opacity: 0.6 }}>Loading…</p> : null}
      {sets && sets.length === 0 && !error ? (
        <div className="app-panel app-panel__body" style={{ marginTop: 16 }}>
          <p style={{ margin: 0, opacity: 0.7 }}>No criteria sets yet. Create the first one to standardize your reviews.</p>
        </div>
      ) : null}
      {sets?.map((s) => (
        <section key={s.id} className="app-panel app-panel__body" style={{ marginTop: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
            <div>
              <strong>{s.name}</strong>{" "}
              <AppStatusText tone={s.status === "PUBLISHED" ? "green" : s.status === "RETIRED" ? "slate" : "amber"}>{s.status === "PUBLISHED" ? "Published" : s.status === "RETIRED" ? "Retired" : "Draft"}</AppStatusText>
              {s.description ? <div style={{ fontSize: 13, opacity: 0.7 }}>{s.description}</div> : null}
            </div>
            <span style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {canManage && s.status === "DRAFT" ? (
                <>
                  <button className="app-secondary-action" disabled={busy} onClick={() => setEditId(editId === s.id ? null : s.id)}>
                    {editId === s.id ? "Close editor" : "Edit draft"}
                  </button>
                  <button className="app-primary-action" disabled={busy} onClick={() => void act(s.id, "publish")}>
                    Publish v{s.versions[0]?.version ?? 1}
                  </button>
                </>
              ) : null}
              {canManage && s.status === "PUBLISHED" ? (
                <button className="app-secondary-action" disabled={busy} onClick={() => void act(s.id, "duplicate")}>
                  Duplicate as v{(s.versions[0]?.version ?? 1) + 1}
                </button>
              ) : null}
              {canManage && s.status !== "RETIRED" ? (
                <button className="app-secondary-action" disabled={busy} onClick={() => void act(s.id, "retire")}>
                  Retire
                </button>
              ) : null}
              <button className="app-secondary-action" onClick={() => setHistoryId(historyId === s.id ? null : s.id)}>
                {historyId === s.id ? "Hide history" : "History"}
              </button>
            </span>
          </div>
          <div style={{ fontSize: 12, opacity: 0.65, marginTop: 6 }}>
            Latest: v{s.versions[0]?.version ?? 1} — {s.versions[0]?.title ?? ""}
            {s.versions[0]?.publishedAt ? ` · published ${formatUserDate(s.versions[0].publishedAt)} (immutable)` : " · draft (editable until published)"}
            {" · updated "}{formatUserDate(s.updatedAt)}
          </div>
          {editId === s.id && s.status === "DRAFT" ? (
            <DraftEditor teamId={teamId} setId={s.id} onSaved={() => { setEditId(null); void load(); }} />
          ) : null}
          {historyId === s.id ? <VersionHistory teamId={teamId} setId={s.id} /> : null}
        </section>
      ))}
    </div>
  );
}

type VersionUsage = { version: number; runCount: number; reviewCount: number; reviewerCount: number; lastUsedAt: string | null };

/**
 * Consumes GET /v1/reviewer-criteria/:setId — full version history + criteria.
 * Phase F-4 — also shows per-version USAGE (from the Copilot run records) and
 * an on-demand COMPARISON between any two versions.
 */
function VersionHistory({ teamId, setId }: { teamId: string; setId: string }) {
  const [detail, setDetail] = useState<{
    versions: Array<Version & { criteria: Array<{ key: string; title: string; required: boolean }> }>;
  } | null>(null);
  const [usage, setUsage] = useState<VersionUsage[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [compareA, setCompareA] = useState<number | null>(null);
  const [compareB, setCompareB] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = (await apiFetch(`/v1/reviewer-criteria/${setId}?teamId=${teamId}`)) as { set: { versions: Array<Version & { criteria: Array<{ key: string; title: string; required: boolean }> }> } };
        if (!cancelled) setDetail({ versions: res.set.versions });
      } catch {
        if (!cancelled) setFailed(true);
      }
      try {
        const u = (await apiFetch(`/v1/reviewer-criteria/${setId}/usage?teamId=${teamId}`)) as { usageAvailable: boolean; usage: VersionUsage[] };
        if (!cancelled && u.usageAvailable) setUsage(u.usage);
      } catch {
        /* usage is additive — history still renders without it */
      }
    })();
    return () => { cancelled = true; };
  }, [teamId, setId]);

  if (failed) return <div className="app-alert app-alert--warn" style={{ marginTop: 8 }} role="alert">Version history is unavailable.</div>;
  if (!detail) return <p style={{ fontSize: 12, opacity: 0.6, marginTop: 8 }} aria-live="polite">Loading history…</p>;

  const usageFor = (version: number) => usage?.find((u) => u.version === version) ?? null;
  const versionByNumber = (n: number | null) => detail.versions.find((v) => v.version === n) ?? null;
  const vA = versionByNumber(compareA);
  const vB = versionByNumber(compareB);

  return (
    <div style={{ marginTop: 8, borderTop: "1px solid var(--app-border,#eee)", paddingTop: 8 }}>
      {detail.versions.length > 1 ? (
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 8, fontSize: 13 }}>
          <span>Compare</span>
          <AppListbox
            value={compareA === null ? "" : String(compareA)}
            options={[
              { value: "", label: "from…" },
              ...detail.versions.map((v) => ({ value: String(v.version), label: `v${v.version}` })),
            ]}
            onChange={(next) => setCompareA(next ? Number(next) : null)}
            ariaLabel={"Compare from version"}
          />
          <AppListbox
            value={compareB === null ? "" : String(compareB)}
            options={[
              { value: "", label: "to…" },
              ...detail.versions.map((v) => ({ value: String(v.version), label: `v${v.version}` })),
            ]}
            onChange={(next) => setCompareB(next ? Number(next) : null)}
            ariaLabel={"Compare to version"}
          />
        </div>
      ) : null}
      {vA && vB && vA.id !== vB.id ? (
        <div className="app-inner-surface app-panel__body" style={{ marginBottom: 8 }}>
          <strong style={{ fontSize: 13 }}>v{vA.version} → v{vB.version}</strong>
          {vA.title !== vB.title ? <p style={{ margin: "4px 0 0", fontSize: 12 }}>Title: “{vA.title}” → “{vB.title}”</p> : null}
          <ul style={{ margin: "4px 0 0", paddingLeft: 18, fontSize: 12 }}>
            {diffCriteria(vA.criteria ?? [], vB.criteria ?? []).map((line, i) => <li key={i}>{line}</li>)}
          </ul>
        </div>
      ) : null}
      {detail.versions.map((v) => {
        const u = usageFor(v.version);
        return (
          <div key={v.id} style={{ marginBottom: 8 }}>
            <div style={{ fontSize: 13 }}>
              <strong>v{v.version}</strong> — {v.title}{" "}
              <AppStatusText tone={v.publishedAt ? "green" : "amber"}>
                {v.publishedAt ? `published ${formatUserDate(v.publishedAt)} · immutable` : "draft"}
              </AppStatusText>
              <span style={{ opacity: 0.6, marginLeft: 6 }}>created {formatUserDate(v.createdAt)}</span>
            </div>
            {u && u.runCount > 0 ? (
              <div style={{ fontSize: 12, opacity: 0.75, marginTop: 2 }}>
                Used in {u.runCount} Copilot run(s) across {u.reviewCount} review(s) by {u.reviewerCount} reviewer(s)
                {u.lastUsedAt ? ` · last used ${formatUserDate(u.lastUsedAt)}` : ""}
              </div>
            ) : u ? (
              <div style={{ fontSize: 12, opacity: 0.55, marginTop: 2 }}>Not used by any Copilot run yet.</div>
            ) : null}
            <ul style={{ margin: "4px 0 0", paddingLeft: 18, fontSize: 12, opacity: 0.8 }}>
              {v.criteria?.map((c) => (
                <li key={c.key}>{c.title}{c.required ? " (required)" : ""}</li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

type DraftServerState = {
  updatedAt: string;
  latestPublished: boolean;
  title: string;
  rows: CriterionRow[];
};

/** Phase F-4 — key-based criteria diff used by conflict compare + version compare. */
function diffCriteria(
  a: Array<{ key: string; title: string; required: boolean }>,
  b: Array<{ key: string; title: string; required: boolean }>,
): string[] {
  const byKey = (list: typeof a) => new Map(list.map((c) => [c.key, c]));
  const mapA = byKey(a);
  const mapB = byKey(b);
  const out: string[] = [];
  for (const [key, c] of mapB) {
    const prev = mapA.get(key);
    if (!prev) out.push(`Added "${key}" — ${c.title}${c.required ? " (required)" : ""}`);
    else if (prev.title !== c.title || prev.required !== c.required) {
      out.push(`Changed "${key}" — ${prev.title}${prev.required ? " (required)" : ""} → ${c.title}${c.required ? " (required)" : ""}`);
    }
  }
  for (const [key, c] of mapA) {
    if (!mapB.has(key)) out.push(`Removed "${key}" — ${c.title}`);
  }
  return out.length > 0 ? out : ["No criteria differences."];
}

/**
 * Consumes PATCH /v1/reviewer-criteria/:setId/draft — edits the latest DRAFT
 * version in place. Published versions are immutable; the API enforces it
 * (409 published_immutable) and this editor only renders for DRAFT sets.
 *
 * Phase F-4 — optimistic concurrency: the editor holds the set's updatedAt
 * it loaded and sends it as expectedUpdatedAt; a 409 draft_conflict opens a
 * conflict panel (Reload latest / Compare changes / Save as new draft when
 * the other change was a publish).
 */
function DraftEditor({ teamId, setId, onSaved }: { teamId: string; setId: string; onSaved: () => void }) {
  const [title, setTitle] = useState("");
  const [rows, setRows] = useState<CriterionRow[] | null>(null);
  const [baseUpdatedAt, setBaseUpdatedAt] = useState<string | null>(null);
  const [conflict, setConflict] = useState<DraftServerState | null>(null);
  const [showCompare, setShowCompare] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [draftTried, setDraftTried] = useState(false);

  const loadServer = useCallback(async (): Promise<DraftServerState | null> => {
    const res = (await apiFetch(`/v1/reviewer-criteria/${setId}?teamId=${teamId}`)) as {
      set: { updatedAt: string; versions: Array<Omit<Version, "criteria"> & { criteria: Array<{ key: string; title: string; required: boolean; reviewGuidance?: string | null }> }> };
    };
    const latest = res.set.versions[0];
    if (!latest) return null;
    return {
      updatedAt: res.set.updatedAt,
      latestPublished: Boolean(latest.publishedAt),
      title: latest.title,
      rows: latest.criteria.map((c) => ({ key: c.key, title: c.title, required: c.required, reviewGuidance: c.reviewGuidance ?? undefined })),
    };
  }, [teamId, setId]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const server = await loadServer();
        if (!cancelled && server) {
          setTitle(server.title);
          setRows(server.rows);
          setBaseUpdatedAt(server.updatedAt);
        }
      } catch {
        if (!cancelled) setErr("The draft could not be loaded.");
      }
    })();
    return () => { cancelled = true; };
  }, [loadServer]);

  function updateRow(i: number, patch: Partial<CriterionRow>) {
    setRows((prev) => (prev ? prev.map((r, idx) => (idx === i ? { ...r, ...patch } : r)) : prev));
  }

  function criteriaBody() {
    return (rows ?? []).map((r, i) => ({ key: r.key.trim(), title: r.title.trim(), required: r.required, order: i, reviewGuidance: r.reviewGuidance?.trim() || undefined }));
  }

  async function save(expected: string | null) {
    if (busy || !rows || !title.trim() || rows.some((r) => !r.key.trim() || !r.title.trim())) {
      setErr("Version title and every criterion key/title are required.");
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      await apiFetch(`/v1/reviewer-criteria/${setId}/draft`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          teamId, title: title.trim(),
          ...(expected ? { expectedUpdatedAt: expected } : {}),
          criteria: criteriaBody(),
        }),
      });
      setConflict(null);
      onSaved();
    } catch (e) {
      if (isApiResponseError(e) && e.statusCode === 409) {
        // Another admin changed the set — load their state for the panel.
        try {
          const server = await loadServer();
          setConflict(server);
          setShowCompare(false);
        } catch {
          setErr("This draft changed on the server and the latest state could not be loaded.");
        }
      } else {
        setErr(
          isApiResponseError(e) && e.statusCode === 403
            ? "Only workspace owners/admins can edit criteria."
            : "The draft could not be saved.",
        );
      }
    } finally {
      setBusy(false);
    }
  }

  async function reloadLatest() {
    setBusy(true);
    try {
      const server = await loadServer();
      if (server) {
        setTitle(server.title);
        setRows(server.rows);
        setBaseUpdatedAt(server.updatedAt);
        setConflict(null);
        setShowCompare(false);
      }
    } catch {
      setErr("The latest version could not be loaded.");
    } finally {
      setBusy(false);
    }
  }

  async function saveAsNewDraft() {
    // Only offered when the conflicting change was a PUBLISH: duplicate the
    // published version as v(N+1) and save this editor's content into it.
    if (busy || !conflict?.latestPublished) return;
    setBusy(true);
    setErr(null);
    try {
      await apiFetch(`/v1/reviewer-criteria/${setId}/duplicate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ teamId }),
      });
      await apiFetch(`/v1/reviewer-criteria/${setId}/draft`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ teamId, title: title.trim(), criteria: criteriaBody() }),
      });
      setConflict(null);
      onSaved();
    } catch {
      setErr("Saving as a new draft failed. Reload the latest version and try again.");
    } finally {
      setBusy(false);
    }
  }

  if (err && !rows) return <div className="app-alert app-alert--warn" style={{ marginTop: 8 }}>{err}</div>;
  if (!rows) return <p style={{ fontSize: 12, opacity: 0.6, marginTop: 8 }} aria-live="polite">Loading draft…</p>;
  return (
    <div style={{ marginTop: 8, borderTop: "1px solid var(--app-border,#eee)", paddingTop: 8, display: "grid", gap: 8 }}>
      {err ? <div className="app-alert app-alert--warn" role="alert">{err}</div> : null}
      {conflict ? (
        <div className="app-alert app-alert--warn" role="alert">
          <p style={{ margin: "0 0 6px" }}>
            <strong>Edit conflict:</strong> this criteria set was changed by someone else
            {conflict.latestPublished ? " (the draft was published)" : ""} since you loaded it. Your changes were NOT saved.
          </p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button className="app-primary-action" onClick={() => void reloadLatest()} disabled={busy}>Reload latest version</button>
            <button className="app-secondary-action" onClick={() => setShowCompare((v) => !v)} disabled={busy} aria-expanded={showCompare}>
              {showCompare ? "Hide comparison" : "Compare changes"}
            </button>
            {conflict.latestPublished ? (
              <button className="app-secondary-action" onClick={() => void saveAsNewDraft()} disabled={busy}>Save as new draft</button>
            ) : (
              <button className="app-secondary-action" onClick={() => void save(null)} disabled={busy}>Overwrite with my changes</button>
            )}
          </div>
          {showCompare ? (
            <ul style={{ margin: "8px 0 0", paddingLeft: 18, fontSize: 12 }}>
              {diffCriteria(conflict.rows, rows).map((line, i) => <li key={i}>{line}</li>)}
              <li style={{ opacity: 0.6 }}>(&quot;Added/Changed&quot; = in your editor; &quot;Removed&quot; = only in the server version.)</li>
            </ul>
          ) : null}
        </div>
      ) : null}
      <div>
        <label className="app-field-label" htmlFor="criteria-draft-version">Version title</label>
        <input id="criteria-draft-version" className="app-input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} />
      </div>
      <CriterionRowsEditor
        idPrefix="criteria-draft"
        rows={rows}
        showErrors={draftTried}
        onChange={updateRow}
        onRemove={(i) => setRows((prev) => (prev ? prev.filter((_, idx) => idx !== i) : prev))}
      />
      <div className="review-panel__actions">
        <button type="button" className="app-secondary-action" onClick={() => setRows((prev) => (prev ? [...prev, { key: "", title: "", required: false }] : prev))} disabled={rows.length >= 50}>Add criterion</button>
        <button
          type="button"
          className="app-primary-action"
          onClick={() => {
            setDraftTried(true);
            if (!title.trim() || !rowsValid(rows)) return;
            void save(baseUpdatedAt);
          }}
          disabled={busy}
          aria-busy={busy || undefined}
        >
          {busy ? "Saving…" : "Save draft"}
        </button>
      </div>
    </div>
  );
}

/**
 * Closure 2026-11-29 (UX-03) — ONE criterion editor for "create" and "edit
 * draft": each criterion is a labelled group (key, what to check, required,
 * remove) on the established form classes (.app-field-label / .app-input /
 * .app-checkbox / .app-field-error), with persistent labels distinct from the
 * examples, and inline errors once the person tries to save.
 */
function criterionErrors(r: CriterionRow): { key?: string; title?: string } {
  return {
    ...(!r.key.trim() ? { key: "Enter a short key." } : /\s/.test(r.key.trim()) ? { key: "Use one word, without spaces." } : {}),
    ...(!r.title.trim() ? { title: "Say what the reviewer should check." } : {}),
  };
}

function CriterionRowsEditor({
  idPrefix,
  rows,
  showErrors,
  onChange,
  onRemove,
}: {
  idPrefix: string;
  rows: CriterionRow[];
  showErrors: boolean;
  onChange: (i: number, patch: Partial<CriterionRow>) => void;
  onRemove: (i: number) => void;
}) {
  const keys = rows.map((r) => r.key.trim().toLowerCase());
  return (
    <div className="review-criteria-rows" data-criteria-rows>
      {rows.map((r, i) => {
        const errs = criterionErrors(r);
        const dup = !errs.key && r.key.trim() !== "" && keys.indexOf(r.key.trim().toLowerCase()) !== i;
        const keyErr = showErrors ? errs.key ?? (dup ? "Each key must be different." : undefined) : undefined;
        const titleErr = showErrors ? errs.title : undefined;
        const id = `${idPrefix}-${i}`;
        return (
          <fieldset key={i} className="review-criterion-row" data-criterion-row={i}>
            <legend className="app-field-label">Criterion {i + 1}</legend>
            <div className="review-criterion-row__fields">
              <div>
                <label className="app-field-label" htmlFor={`${id}-key`}>Key</label>
                <input
                  id={`${id}-key`}
                  className="app-input"
                  value={r.key}
                  onChange={(e) => onChange(i, { key: e.target.value })}
                  maxLength={60}
                  placeholder="completeness"
                  aria-invalid={keyErr ? true : undefined}
                  aria-describedby={`${id}-key-help`}
                />
                {keyErr ? (
                  <p className="app-field-error" id={`${id}-key-help`} data-criterion-error="key">{keyErr}</p>
                ) : (
                  <p className="app-field-help" id={`${id}-key-help`}>One word, for example completeness.</p>
                )}
              </div>
              <div>
                <label className="app-field-label" htmlFor={`${id}-title`}>What the reviewer checks</label>
                <input
                  id={`${id}-title`}
                  className="app-input"
                  value={r.title}
                  onChange={(e) => onChange(i, { title: e.target.value })}
                  maxLength={200}
                  placeholder="Required context is present"
                  aria-invalid={titleErr ? true : undefined}
                  aria-describedby={`${id}-title-help`}
                />
                {titleErr ? (
                  <p className="app-field-error" id={`${id}-title-help`} data-criterion-error="title">{titleErr}</p>
                ) : (
                  <p className="app-field-help" id={`${id}-title-help`}>One sentence a reviewer can answer yes or no.</p>
                )}
              </div>
            </div>
            <div className="review-criterion-row__foot">
              <label className="review-check-row">
                <input
                  type="checkbox"
                  className="app-checkbox"
                  checked={r.required}
                  onChange={(e) => onChange(i, { required: e.target.checked })}
                />
                <span>Required</span>
              </label>
              <button
                type="button"
                className="app-ghost-action"
                onClick={() => onRemove(i)}
                disabled={rows.length === 1}
                title={rows.length === 1 ? "A criteria set needs at least one criterion." : undefined}
                data-criterion-remove={i}
              >
                Remove criterion {i + 1}
              </button>
            </div>
          </fieldset>
        );
      })}
    </div>
  );
}

const rowsValid = (rows: CriterionRow[]) => {
  const keys = rows.map((r) => r.key.trim().toLowerCase());
  return rows.every((r) => Object.keys(criterionErrors(r)).length === 0) && new Set(keys).size === keys.length;
};

function CreateForm({ teamId, onCreated }: { teamId: string; onCreated: () => void }) {
  const [name, setName] = useState("");
  const [title, setTitle] = useState("");
  const [rows, setRows] = useState<CriterionRow[]>([{ key: "completeness", title: "Required context is present", required: true }]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [tried, setTried] = useState(false);

  function updateRow(i: number, patch: Partial<CriterionRow>) {
    setRows((prev) => prev.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  }

  async function submit() {
    setTried(true);
    if (busy) return;
    if (!name.trim() || !title.trim() || !rowsValid(rows)) {
      setErr("Some fields need attention. Fix the highlighted fields, then create the draft.");
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      await apiFetch(`/v1/reviewer-criteria`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          teamId, name: name.trim(), title: title.trim(),
          criteria: rows.map((r, i) => ({ key: r.key.trim(), title: r.title.trim(), required: r.required, order: i, reviewGuidance: r.reviewGuidance?.trim() || undefined })),
        }),
      });
      onCreated();
    } catch (e) {
      setErr(isPlanRefusal(e) ? PLAN_REFUSAL_COPY : isApiResponseError(e) && e.statusCode === 403 ? "Only workspace owners/admins can author criteria." : "Could not create the criteria set.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="app-panel" style={{ marginTop: 12 }} aria-labelledby="criteria-create-title" data-criteria-create>
      <div className="app-panel__head">
        <h3 className="app-panel__title" id="criteria-create-title">New criteria set</h3>
      </div>
      <form
        className="app-panel__body review-panel-stack"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <p className="app-field-help" style={{ margin: 0 }}>
          A criteria set starts as a draft. You can edit it until you publish it; a published version never changes.
        </p>
        {err ? <div className="app-alert app-alert--warn" role="alert">{err}</div> : null}
        <div className="review-field-grid">
          <div>
            <label className="app-field-label" htmlFor="criteria-create-name">Set name</label>
            <input id="criteria-create-name" className="app-input" value={name} onChange={(e) => setName(e.target.value)} maxLength={160} placeholder="Insurance intake review" aria-invalid={tried && !name.trim() ? true : undefined} />
            {tried && !name.trim() ? <p className="app-field-error" data-criterion-error="name">Enter a name for the set.</p> : <p className="app-field-help">What these criteria are for.</p>}
          </div>
          <div>
            <label className="app-field-label" htmlFor="criteria-create-version">Version title</label>
            <input id="criteria-create-version" className="app-input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} placeholder="Baseline v1" aria-invalid={tried && !title.trim() ? true : undefined} />
            {tried && !title.trim() ? <p className="app-field-error" data-criterion-error="version">Enter a version title.</p> : <p className="app-field-help">Shown in the version history.</p>}
          </div>
        </div>
        <CriterionRowsEditor
          idPrefix="criteria-create"
          rows={rows}
          showErrors={tried}
          onChange={updateRow}
          onRemove={(i) => setRows((prev) => prev.filter((_, idx) => idx !== i))}
        />
        <div className="review-panel__actions">
          <button type="button" className="app-secondary-action" onClick={() => setRows((prev) => [...prev, { key: "", title: "", required: false }])} disabled={rows.length >= 50}>Add criterion</button>
          <button type="submit" className="app-primary-action" disabled={busy} aria-busy={busy || undefined}>{busy ? "Creating…" : "Create draft"}</button>
        </div>
      </form>
    </section>
  );
}
