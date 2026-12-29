"use client";
import { confirmationText } from "../../../../lib/confirmation-copy";
import { useEvidenceCopy as useExpansionCopy } from "../../../../lib/evidence-copy/use-evidence-copy";

/**
 * PROOVRA Phase 3A — Redaction project workspace.
 *
 * Bounded operator surface for a single project. Composes:
 *
 *   * Project header with state + artifact kind + provenance link
 *   * Version history panel (newest → oldest, with state chips)
 *   * Per-version: region viewer (image / PDF; video and audio show a
 *     "regions are not supported" notice), detection
 *     review panel, approval panel
 *   * Activity timeline
 *
 * Hard rules:
 *   * The viewer renders the ORIGINAL bytes overlaid with redaction
 *     regions ONLY for authoring purposes. The derivative is what
 *     consumers downstream see — this page is the operator surface.
 *   * Every action is server-side gated; the UI just reflects what
 *     the API accepted.
 */

import { use, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";

import { identifierLabel } from "@proovra/shared";

import { PageRouteGate } from "../../../../components/navigation/PageRouteGate";
import {
  StepUpModal,
  useStepUpAction,
} from "../../../../components/identity-security/StepUpModal";
import { apiFetch } from "../../../../lib/api";
import { toSafeUserError } from "../../../../lib/feedback/toSafeUserError";
import { useOptionalPlatformContext, useTeamId, useTenantGuard } from "../../../../lib/platform-context";

import { ImageRedactionViewer } from "../../../../components/redaction/ImageRedactionViewer";
import { PdfRedactionViewer } from "../../../../components/redaction/PdfRedactionViewer";
import { VideoRedactionViewer } from "../../../../components/redaction/VideoRedactionViewer";
import { VideoReviewWorkspace } from "../../../../components/redaction/VideoReviewWorkspace";
import { DetectionReviewPanel } from "../../../../components/redaction/DetectionReviewPanel";
import { ApprovalPanel } from "../../../../components/redaction/ApprovalPanel";
import { VersionHistoryPanel } from "../../../../components/redaction/VersionHistoryPanel";
// PHASE 12B (Evidence Operations) — product surfaces for two previously
// unreachable ops: DELETE /v1/redaction/regions/:id (region removal) and
// GET /v1/redaction/evidence/:evidenceId/detection-manifest.
import {
  RegionListPanel,
  type RedactionRegionRow,
} from "../../../../components/redaction/RegionListPanel";
import { DetectionManifestPanel } from "../../../../components/redaction/DetectionManifestPanel";
// Batch J — GET /v1/redaction/projects/:id/activity (the promised timeline).
import {
  REDACTION_READ_ONLY_MESSAGE,
  REDACTION_READ_ONLY_TITLE,
  useRedactionReadOnly,
} from "../../../../lib/redaction/read-only";
import { RedactionActivityPanel } from "../../../../components/redaction/RedactionActivityPanel";
import { useConfirmAction } from "../../../../components/ui/ConfirmActionModal";
import type { QuarantineOutcome } from "../../../../components/redaction/ApprovalPanel";
import {
  isDerivativeInFlight,
  useDerivativePolling,
} from "../../../../components/redaction/useDerivativePolling";

type ProjectProjection = {
  schemaVersion: string;
  generatedAtUtc: string;
  id: string;
  evidenceId: string;
  artifactKind: "IMAGE" | "PDF" | "VIDEO" | "AUDIO";
  title: string | null;
  state: string;
  publishedVersion: VersionProjection | null;
  versions: VersionProjection[];
  limitations: ReadonlyArray<string>;
};

type VersionProjection = {
  id: string;
  versionOrdinal: number;
  state: string;
  authoredByUserId: string;
  createdAtUtc: string;
  submittedAtUtc: string | null;
  approvedAtUtc: string | null;
  publishedAtUtc: string | null;
  rationale: string | null;
  regionCount: number;
  // PHASE 12B — the server projection now returns the authored regions,
  // so the operator can see and remove what will be masked.
  regions: ReadonlyArray<RedactionRegionRow>;
  acceptedDetectionCount: number;
  rejectedDetectionCount: number;
  approvals: ReadonlyArray<{
    id: string;
    verdict: string;
    approverUserId: string;
    decidedAtUtc: string;
    rationale: string | null;
  }>;
  derivative: {
    id: string;
    state: string;
    kind: string;
    fileSha256: string | null;
    failureReason: string | null;
  } | null;
};

/**
 * The redaction routes refuse with a flat `{ denial }`, which `apiFetch`
 * carries on `details`: the code the operator needs is there, never on the
 * error itself.
 */
function refusalBanner(err: unknown, fallback: string): string {
  const denial = (err as { details?: { denial?: unknown } } | null)?.details?.denial;
  return typeof denial === "string"
    ? `Refused: ${identifierLabel(denial)}`
    : toSafeUserError(err, { message: fallback }).message;
}

export default function RedactionProjectPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  return (
    <PageRouteGate routeId="workspace.review_redaction">
      <RedactionProjectShell params={params} />
    </PageRouteGate>
  );
}

function RedactionProjectShell({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const expansionCopy = useExpansionCopy();
  const { projectId } = use(params);
  const [project, setProject] = useState<ProjectProjection | null>(null);
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(
    null,
  );
  const [banner, setBanner] = useState<string | null>(null);
  // A failed FIRST load is a failure, not an endless "Loading…".
  const [loadError, setLoadError] = useState<string | null>(null);
  // Bumped after every mutation this page performs so the activity
  // timeline is reread from the server, never patched locally.
  const [activityRevision, setActivityRevision] = useState(0);
  const hasProjectRef = useRef(false);
  const { confirm } = useConfirmAction();
  // Active workspace id — the step-up challenge is minted against this
  // tenant. Publishing a redacted derivative is a sensitive, irreversible
  // disclosure action, so when the backend answers STEP_UP_REQUIRED the
  // hook opens the modal and resumes the EXACT publish request with the
  // challenge header. Reuses the existing enterprise step-up flow — no
  // parallel implementation, and viewing / authoring are never gated.
  const teamId = useTeamId();
  const stepUp = useStepUpAction({ teamId });
  // §10.3 stale-response guard — a workspace switch between request and
  // response makes the payload another tenant's data; drop it.
  const { stamp, isStale } = useTenantGuard();
  // PRO-R3-06 / DEC-10 — a lapsed entitlement keeps this project readable
  // (download and quarantine included); every authoring control is withheld.
  const readOnly = useRedactionReadOnly();

  const refresh = useCallback(async () => {
    const captured = stamp();
    try {
      const res = await apiFetch(`/v1/redaction/projects/${projectId}`, {
        method: "GET",
      });
      if (isStale(captured)) return; // workspace changed mid-flight — discard
      const p = res?.project as ProjectProjection | undefined;
      setProject(p ?? null);
      hasProjectRef.current = Boolean(p);
      setLoadError(
        p
          ? null
          : "This redaction project could not be loaded. It may not exist in the current workspace, or you may not have access.",
      );
      if (p && !selectedVersionId && p.versions.length > 0) {
        setSelectedVersionId(p.versions[0].id);
      }
    } catch {
      if (isStale(captured)) return;
      // Keep whatever we already showed on a transient poll failure; only
      // the initial load reports the failure.
      if (!hasProjectRef.current) {
        setLoadError(
          "This redaction project could not be loaded. It may not exist in the current workspace, or you may not have access.",
        );
      }
    }
  }, [projectId, selectedVersionId, stamp, isStale]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Macro-Wave A1 — while any version's derivative is QUEUED/RENDERING,
  // poll the projection so the operator sees the render progress without
  // reloading. Stops on unmount, when nothing is in flight, and on
  // workspace change (tenant-generation keyed inside the hook).
  const derivativeInFlight = useMemo(
    () =>
      (project?.versions ?? []).some((v) =>
        isDerivativeInFlight(v.derivative?.state),
      ),
    [project],
  );
  useDerivativePolling({ active: derivativeInFlight, refresh });

  const selectedVersion = useMemo(
    () =>
      project?.versions.find((v) => v.id === selectedVersionId) ?? null,
    [project, selectedVersionId],
  );

  // B5B-F-203 — one create per click: a double click raced two inserts for
  // the same ordinal (the second a 500). A ref, so two clicks in one frame
  // cannot both pass.
  const newVersionInFlight = useRef(false);
  const [creatingVersion, setCreatingVersion] = useState(false);
  const onNewVersion = useCallback(async () => {
    if (newVersionInFlight.current) return;
    newVersionInFlight.current = true;
    setCreatingVersion(true);
    try {
      const res = await apiFetch(
        `/v1/redaction/projects/${projectId}/versions`,
        { method: "POST", body: "{}" },
      );
      setBanner(
        `Created version v${(res?.versionOrdinal ?? "?") as number}.`,
      );
      setSelectedVersionId(res?.versionId ?? null);
      await refresh();
      setActivityRevision((v) => v + 1);
    } catch (err) {
      setBanner(refusalBanner(err, "We couldn't create a new version."));
    } finally {
      newVersionInFlight.current = false;
      setCreatingVersion(false);
    }
  }, [projectId, refresh]);

  const onTransition = useCallback(
    async (
      versionId: string,
      action: "submit" | "approve" | "publish" | "derivative",
      verdict?: "APPROVE" | "REJECT" | "REQUEST_CHANGES",
      rationale?: string,
    ) => {
      const url = `/v1/redaction/versions/${versionId}/${action}`;
      const body =
        action === "approve"
          ? JSON.stringify({ verdict, rationale })
          : JSON.stringify({ rationale });
      try {
        if (action === "publish") {
          // PUBLISH is the sensitive, irreversible disclosure step. Run it
          // INSIDE runStepUpAction: if the backend gate answers
          // STEP_UP_REQUIRED, the modal opens and, on successful step-up,
          // the hook resumes THIS exact publish request with the challenge
          // header injected on retry (never spelled out here). When no
          // challenge is demanded the wrapper is a transparent no-op.
          await stepUp.runStepUpAction(async (headers) =>
            apiFetch(url, {
              method: "POST",
              headers: { "Content-Type": "application/json", ...(headers ?? {}) },
              body,
            }),
          );
        } else {
          await apiFetch(url, { method: "POST", body });
        }
        setBanner(`Version transitioned (${action}).`);
        await refresh();
        setActivityRevision((v) => v + 1);
        return true;
      } catch (err) {
        // Cancelling step-up must NOT publish and must NOT surface a scary
        // error — the operator deliberately backed out.
        const code = (err as { code?: string })?.code;
        if (code === "STEP_UP_CANCEL") {
          setBanner("Step-up cancelled — the redaction was not published.");
          return false;
        }
        setBanner(refusalBanner(err, `We couldn't complete the ${action} action.`));
        return false;
      }
    },
    [refresh, stepUp],
  );

  /**
   * Batch J — administrator quarantine of a redacted copy.
   *
   *   POST /v1/redaction/derivatives/:id/quarantine  { reason: 1..120 }
   *   (redaction.administer; 403 not an administrator, 404 not found)
   *
   * Destructive and terminal (a quarantined copy cannot be re-rendered or
   * downloaded), so it is confirmed first. Success is only announced after
   * the project projection is reread and shows the copy as QUARANTINED.
   */
  const onQuarantine = useCallback(
    async (
      versionId: string,
      derivativeId: string,
      reason: string,
    ): Promise<QuarantineOutcome> => {
      const ok = await confirm({
        title: confirmationText("Quarantine this redacted copy?", expansionCopy.locale),
        description:
          confirmationText("The copy can no longer be downloaded, published or re-rendered. This is an administrator decision and is recorded in the activity timeline. It cannot be undone from this page.", expansionCopy.locale),
        confirmLabel: confirmationText("Quarantine copy", expansionCopy.locale),
        tone: "danger",
      });
      if (!ok) return { kind: "cancelled" };
      const captured = stamp();
      try {
        await apiFetch(
          `/v1/redaction/derivatives/${encodeURIComponent(derivativeId)}/quarantine`,
          { method: "POST", body: JSON.stringify({ reason }) },
        );
      } catch (err) {
        const status = (err as { statusCode?: number })?.statusCode;
        if (status === 403) {
          return {
            kind: "error",
            message: "Only redaction administrators can quarantine a redacted copy.",
          };
        }
        if (status === 404) {
          return {
            kind: "error",
            message: "This redacted copy no longer exists in the current workspace. Refresh the project.",
          };
        }
        return {
          kind: "error",
          message: toSafeUserError(err, {
            message: "The redacted copy could not be quarantined. Nothing was changed.",
          }).message,
        };
      }
      setActivityRevision((v) => v + 1);
      try {
        const res = await apiFetch(
          `/v1/redaction/projects/${encodeURIComponent(projectId)}`,
          { method: "GET" },
        );
        if (isStale(captured)) return { kind: "cancelled" };
        const p = res?.project as ProjectProjection | undefined;
        if (p) setProject(p);
        const reread = p?.versions.find((v) => v.id === versionId)?.derivative;
        if (reread?.id === derivativeId && reread.state === "QUARANTINED") {
          return { kind: "done", message: "Redacted copy quarantined. The saved project shows it as quarantined." };
        }
        return {
          kind: "error",
          message: "The quarantine was sent, but the saved project does not show the copy as quarantined yet. Refresh before acting on it.",
        };
      } catch {
        return {
          kind: "error",
          message: "The quarantine was sent, but the project could not be reloaded to confirm it. Refresh before acting on it.",
        };
      }
    },
    [confirm, isStale, projectId, stamp],
  );

  if (!project) {
    if (loadError) {
      return (
        <div role="alert" data-redaction-project-error style={{ padding: 40, textAlign: "center" }}>
          {loadError}
        </div>
      );
    }
    return (
      <div role="status" style={{ padding: 40, textAlign: "center" }}>{expansionCopy.text("Loading…")}</div>
    );
  }

  return (
    <div data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      data-redaction-project-page
      data-redaction-project-id={projectId}
      style={{
        padding: 20,
        maxWidth: 1320,
        margin: "0 auto",
        color: "#0f172a",
        fontFamily: "Inter, system-ui, sans-serif",
      }}
    >
      <header
        style={{
          display: "flex",
          alignItems: "baseline",
          justifyContent: "space-between",
          marginBottom: 12,
          gap: 12,
        }}
      >
        <div>
          <Link data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} href="/redaction" style={{ color: "#475569", fontSize: 12 }}>{expansionCopy.text("← All projects")}</Link>
          <h1 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ fontSize: 20, marginBottom: 4, marginTop: 6 }}>
            {expansionCopy.text(project.title ?? `Project ${project.id.slice(0, 8)}`)}
          </h1>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ color: "#475569", fontSize: 12, margin: 0 }}>{expansionCopy.text("Evidence ")}<code>{project.evidenceId}</code>{expansionCopy.text(" ·")}{expansionCopy.text(" ")}
            <code>{project.artifactKind}</code>{expansionCopy.text(" · state")}{expansionCopy.text(" ")}
            <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-redaction-project-state>{expansionCopy.text(identifierLabel(project.state))}</strong>
          </p>
        </div>
        {expansionCopy.text(readOnly ? null : (
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            type="button"
            data-redaction-new-version
            onClick={onNewVersion}
            disabled={creatingVersion}
            aria-busy={creatingVersion}
            style={primaryButton}
          >
            {expansionCopy.text(creatingVersion ? "Creating…" : "+ New version")}
          </button>
        ))}
      </header>

      {expansionCopy.text(readOnly ? (
        <div className="app-alert app-alert--warn" role="status" data-redaction-read-only style={{ marginBottom: 10 }}>
          <strong>{REDACTION_READ_ONLY_TITLE}</strong>
          <p>{REDACTION_READ_ONLY_MESSAGE}</p>
        </div>
      ) : null)}

      {/* Reuses the existing step-up flow — the modal opens only when the
          backend answers STEP_UP_REQUIRED for the publish request. */}
      <StepUpModal control={stepUp} />

      {expansionCopy.text(banner ? (
        <div
          data-redaction-banner
          style={{
            marginBottom: 10,
            padding: "8px 12px",
            borderRadius: 8,
            background: "rgba(15, 23, 42, 0.05)",
            fontSize: 12,
          }}
        >
          {banner}
        </div>
      ) : null)}

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "320px 1fr",
          gap: 14,
        }}
      >
        <aside>
          <VersionHistoryPanel
            versions={project.versions}
            selectedId={selectedVersionId}
            onSelect={setSelectedVersionId}
          />
        </aside>

        <div>
          {expansionCopy.text(selectedVersion ? (
            <VersionWorkspace
              project={project}
              version={selectedVersion}
              readOnly={readOnly}
              onTransition={onTransition}
              onQuarantine={onQuarantine}
              onChanged={() => {
                void refresh();
                setActivityRevision((v) => v + 1);
              }}
            />
          ) : (
            <div
              data-redaction-no-version
              style={{
                padding: 20,
                background: "#fff",
                border: "1px solid rgba(15, 23, 42, 0.08)",
                borderRadius: 10,
                color: "#475569",
                fontSize: 13,
              }}
            >
              {expansionCopy.text(readOnly
                ? "This project has no versions."
                : "Create a new version to begin authoring redactions.")}
            </div>
          ))}
        </div>
      </div>

      <RedactionActivityPanel
        projectId={projectId}
        versions={project.versions}
        selectedVersionId={selectedVersionId}
        revision={activityRevision}
      />

      <footer
        data-redaction-limitations-footer
        style={{
          marginTop: 18,
          padding: 10,
          background: "rgba(15, 23, 42, 0.04)",
          border: "1px dashed rgba(15, 23, 42, 0.18)",
          borderRadius: 8,
          fontSize: 11,
          color: "#475569",
        }}
      >
        <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ color: "#0f172a" }}>{expansionCopy.text("Redaction platform limitations")}</strong>
        <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
          {expansionCopy.text(project.limitations.map((l) => (
            <li key={l}>
              <code>{l}</code>
            </li>
          )))}
        </ul>
      </footer>
    </div>
  );
}

function VersionWorkspace({
  project,
  version,
  readOnly,
  onTransition,
  onQuarantine,
  onChanged,
}: {
  project: ProjectProjection;
  version: VersionProjection;
  /** PRO-R3-06 — the entitlement lapsed: reads, download and quarantine only. */
  readOnly: boolean;
  onQuarantine: (
    versionId: string,
    derivativeId: string,
    reason: string,
  ) => Promise<QuarantineOutcome>;
  onTransition: (
    versionId: string,
    action: "submit" | "approve" | "publish" | "derivative",
    verdict?: "APPROVE" | "REJECT" | "REQUEST_CHANGES",
    rationale?: string,
  ) => Promise<void | boolean>;
  onChanged: () => void;
}) {
  const expansionCopy = useExpansionCopy();
  const viewerUserId = useOptionalPlatformContext()?.envelope?.user?.id ?? null;
  // A read-only project is shown as a locked version: every viewer and panel
  // already withholds authoring on a locked version.
  const locked = readOnly || version.state !== "DRAFT";
  return (
    <div data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      data-redaction-version-workspace
      data-redaction-version-id={version.id}
      style={{
        display: "grid",
        gap: 12,
      }}
    >
      <header
        style={{
          display: "flex",
          gap: 8,
          alignItems: "baseline",
          background: "#fff",
          padding: 10,
          borderRadius: 10,
          border: "1px solid rgba(15, 23, 42, 0.08)",
        }}
      >
        <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ fontSize: 14 }}>{expansionCopy.text("Version v")}{version.versionOrdinal}
        </strong>
        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ fontSize: 11, color: "#475569" }}>{expansionCopy.text("Status: ")}{expansionCopy.text(identifierLabel(version.state))}
        </span>
        <span style={{ flex: 1 }} />
        <small data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ color: "#475569", fontSize: 11 }}>
          {version.regionCount}{expansionCopy.text(" regions ·")}{expansionCopy.text(" ")}
          {version.acceptedDetectionCount}{expansionCopy.text(" accepted ·")}{expansionCopy.text(" ")}
          {version.rejectedDetectionCount}{expansionCopy.text(" rejected")}</small>
      </header>

      {project.artifactKind === "IMAGE" ? (
        <ImageRedactionViewer
          evidenceId={project.evidenceId}
          versionId={version.id}
          versionLocked={locked}
          regions={version.regions ?? []}
          onChanged={onChanged}
        />
      ) : project.artifactKind === "PDF" ? (
        <PdfRedactionViewer
          evidenceId={project.evidenceId}
          projectId={project.id}
          versionId={version.id}
          versionLocked={locked}
          regions={version.regions ?? []}
          onChanged={onChanged}
        />
      ) : project.artifactKind === "VIDEO" ? (
        <>
          <VideoRedactionViewer />
          <VideoReviewWorkspace
            evidenceId={project.evidenceId}
            versionId={version.id}
            versionLocked={locked}
            onChanged={onChanged}
          />
        </>
      ) : (
        <div
          data-redaction-viewer-audio
          style={{
            padding: 12,
            background: "#fff",
            border: "1px solid rgba(15, 23, 42, 0.08)",
            borderRadius: 10,
            fontSize: 13,
          }}
        >{expansionCopy.text("Audio regions are not supported. Redaction regions are drawn and blacked out on image and PDF records only; for an audio record no redacted copy is produced, and the original audio is never modified.")}</div>
      )}

      {/* PHASE 12B — authored regions, with server-gated removal. The
          list is the server projection; removal calls
          DELETE /v1/redaction/regions/:id and then re-reads. */}
      <RegionListPanel
        regions={version.regions ?? []}
        versionLocked={locked}
        onChanged={onChanged}
      />

      <DetectionReviewPanel
        versionId={version.id}
        versionLocked={locked}
        onChanged={onChanged}
      />

      {/* PHASE 12B — bounded, count-only detection record for every
          published version of this evidence. Read-only. */}
      <DetectionManifestPanel evidenceId={project.evidenceId} />

      <ApprovalPanel
        version={version}
        artifactKind={project.artifactKind}
        viewerUserId={viewerUserId}
        readOnly={readOnly}
        onTransition={onTransition}
        onQuarantine={(derivativeId, reason) =>
          onQuarantine(version.id, derivativeId, reason)
        }
      />
    </div>
  );
}

const primaryButton = {
  padding: "6px 12px",
  border: "1px solid var(--btn-primary-border)",
  background: "var(--btn-primary-bg)",
  color: "#fafafa",
  fontWeight: 600,
  fontSize: 12,
  borderRadius: 8,
  cursor: "pointer",
} as const;
