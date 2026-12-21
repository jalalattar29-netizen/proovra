"use client"; import { ownedPresentationText } from "../../lib/owned-presentation-copy";
import { useCasesCopy as useExpansionCopy } from "../../lib/cases-copy/use-cases-copy";

/**
 * Phase C1 — Matter Workspace (canonical tabbed surface).
 *
 * Consumes the Phase 32.8D matter envelope
 * (`GET /v1/cases/:id/matter-workspace`) and renders the eleven
 * operational facets the spec calls for:
 *
 *   Overview · Evidence · Timeline · Graph · Holds · Decisions ·
 *   Risk · Communications · Assignments · Audit · Export
 *
 * Each tab is a focused, read-mostly view onto one slice of the
 * envelope. Mutations (rename, status change, link/unlink evidence,
 * comment, etc.) continue to live on the existing
 * `CaseWorkspace.tsx` scroll-spy surface — this component is the
 * canonical operator-facing navigation layer above it, with
 * deliberate empty-state discipline.
 *
 * Hard rules:
 *   * Every section MUST render either real data, an operationally
 *     meaningful empty state, or a degraded-section badge. No blank
 *     panels.
 *   * Vocabulary discipline: never overclaims authenticity,
 *     admissibility, or legal status. Operational labels only.
 *   * Read-mostly. Action affordances delegate to existing audited
 *     per-domain endpoints. The Evidence Discussion + Reviewer
 *     inline actions live on their own audited surfaces; the
 *     `onOpenEvidence` callback opens the Evidence detail page for
 *     evidence-scoped mutations.
 *   * Phase G4.2 — the legacy classic scroll-spy surface is retired.
 *     `/cases/[id]/classic` redirects here.
 *   * No CSS framework dependency — uses inline styles + minimal
 *     existing utility classes so the component is portable.
 */

import { getDisplayTitle } from "../../app/(app)/evidence/lib/evidence-library-status";
import { toSafeUserError } from "../../lib/feedback/toSafeUserError";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { apiFetch } from "../../lib/api";
import { identifierLabel } from "@proovra/shared";
import { useConfirmAction } from "../ui/ConfirmActionModal";
// P2-4 — the canonical output state travels with each board row.
import type { EvidenceOutputState } from "@proovra/shared";
// Phase 7B (visual-only) — canonical shared design-system primitives.
// PageShell/PageHeader/PageSection come from the barrel; Card / Button /
// Badge / EmptyState are DEEP-imported (the barrel serves the LEGACY
// four). No data-fetching, permission, or routing behaviour changes.
import { PageShell } from "../ui";
import { Button } from "../ui/Button";
import { EmptyState as UiEmptyState } from "../ui/EmptyState";
import Link from "next/link";
import { Search } from "lucide-react";
// UNIVERSAL CASE HEADER — the same component the Personal / Small-Business
// branch renders. Sharing the implementation (rather than re-describing the
// anatomy here) is what makes the two branches structurally identical.
import { CaseDetailHeader, SettingsTab } from "./simple-case-detail/SimpleCaseDetail";
import type { MatterWorkspaceCaseHeader, MatterWorkspaceEnvelope } from "./types";
import { useToast } from "../ui";
import { useRouter } from "next/navigation";
// Phase 6 (SCOPE B) — canonical case-assignment picker. The modal was
// already built (POST /v1/cases/:id/assignments) but orphaned; wiring
// it into the Assignments tab is the only missing piece.
import {
  AssignmentPickerModal,
  EvidenceLinkModal,
  type AssignmentRole,
  type EvidenceLinkRole,
} from "./matter-modals";
import { GovernanceSummary } from "../governance/GovernanceSummary";
// The READ of the one group-responsibility authority. Shared with
// SimpleCaseDetail and the evidence surface so all three say the same thing.
import { TeamResponsibilityPanel } from "../collaboration/TeamResponsibilityPanel";
import { PresenceIndicator } from "../presence/PresenceIndicator";
import { CaseRiskPanel } from "../hidden-feature-panels/HiddenFeaturePanels";
// Phase Final-Closure-Verification — mount SiuPanel inside the matter
// workspace as a dedicated "SIU" tab. The component is the canonical
// surface for SIU profile + indicators + checklist + exports; it
// already calls the right backend endpoints and renders
// `reviewIndicators`. Prior to this mount SiuPanel was orphaned —
// the file existed and was tested but no host page imported it.
import { SiuPanel } from "../../app/(app)/cases/components/SiuPanel";
import { SiuWorklistPanel } from "../../app/(app)/cases/components/SiuWorklistPanel";
// O1 — who can open the case, and the grant / revoke controls.
import { MatterAccessTab } from "./MatterAccessTab";
import {
  CASE_NOTES_FILTER_SCOPE_MESSAGE,
  LOAD_OLDER_NOTES_LABEL,
  caseNotesTruncationMessage,
} from "./case-notes-page";
import { useOlderCaseNotes } from "./use-older-case-notes";
import type { CaseScope } from "./types";
import { usePlatformContext } from "../../lib/platform-context";
import { ReasonedActionButton } from "../../app/(app)/evidence/[id]/components/ReasonedActionButton";

// =============================================================================
// Envelope shape (mirror of services/api/src/services/cases/matter-workspace.service.ts)
// =============================================================================

/** The envelope carries the stored title (often null) and the file names; the cascade names the row. */
function evidenceRowTitle(row: { id: string; title?: string | null; type?: string | null }): string {
  return getDisplayTitle(row as Parameters<typeof getDisplayTitle>[0]);
}

type SectionStatus = "ok" | "degraded" | "unavailable" | "not_applicable";

type MatterEnvelope = {
  generatedAt: string;
  case: {
    id: string;
    name: string;
    referenceNumber: string | null;
    description: string | null;
    status: string;
    priority: string;
    scope: CaseScope;
    ownerUserId: string;
    teamId: string | null;
    closedAtUtc: string | null;
    closureReason: string | null;
    createdAt: string;
    updatedAt: string;
  };
  viewer: {
    userId: string;
    role: string;
    canManage?: boolean;
    // Phase 6 (SCOPE B) — capability flags emitted by the backend
    // envelope (matter-workspace.service.ts `viewer`). `canAssign`
    // mirrors the canonical `evaluateCaseMutationPermission("ASSIGN")`
    // guard, so the Assignments tab renders the assign/unassign
    // controls exactly when the backend would accept the mutation.
    canAssign?: boolean;
    // Who may link / unlink evidence on this case — the same evaluator the
    // POST/DELETE evidence-links routes use (EVIDENCE_LINK).
    canLinkEvidence?: boolean;
    canUnlinkEvidence?: boolean;
    // Who may give / remove individual case access (MANAGE_ACCESS).
    canManageAccess?: boolean;
    disabledReasons?: Readonly<Record<string, string>>;
    activeAssignmentRoles?: ReadonlyArray<string>;
  };
  risk: {
    status: SectionStatus;
    data: {
      riskScore?: number;
      riskLevel?: string;
      reasonCodes?: ReadonlyArray<string>;
      recommendedAction?: string | null;
    } | null;
    sampledAtUtc: string;
  };
  sections: {
    commandSummary: {
      status: SectionStatus;
      data: {
        linkedEvidenceCount: number;
        recentlyLinkedCount: number;
        activeCaseHoldsCount: number;
        affectedEvidenceHoldsCount: number;
        pendingReviewCount: number;
        openEscalationsCount: number;
        activeAssignmentCount: number;
      } | null;
    };
    evidence: {
      status: SectionStatus;
      items: ReadonlyArray<{
        id: string;
        title: string;
        type: string;
        status: string;
        verificationStatus: string | null;
        lifecycleState: string | null;
        createdAt: string;
        reportReady: boolean;
        packageReady: boolean;
        /** P2-4 — the server's canonical output state. Rendered, never derived. */
        outputs?: {
          report: { state: EvidenceOutputState };
          verificationPackage: { state: EvidenceOutputState };
        };
        linkRole: string | null;
        /** The case-evidence link row, when the record is linked through one. */
        linkId?: string | null;
        linkSource?: string | null;
      }>;
    };
    relationships: {
      status: SectionStatus;
      links: ReadonlyArray<{
        id: string;
        evidenceId: string;
        role: string;
        source: string;
        linkedAtUtc: string;
      }>;
      relationships: ReadonlyArray<{
        id: string;
        sourceEvidenceId: string;
        targetEvidenceId: string;
        relationshipType: string;
        createdAt: string;
      }>;
      counts: {
        primary: number;
        supporting: number;
        related: number;
        duplicate: number;
        derived: number;
        context: number;
      };
    };
    workflows: {
      status: SectionStatus;
      items: ReadonlyArray<{
        id: string;
        workflowType: string;
        status: string;
        title: string;
        priority: string;
        dueAtUtc: string | null;
      }>;
    };
    reviewerCoordination: {
      status: SectionStatus;
      data: {
        queuedCount: number;
        assignedCount: number;
        inReviewCount: number;
        needsInfoCount: number;
        overdueCount: number;
        openEscalationsCount: number;
        unresolvedReviewerCommentsCount: number;
        unresolvedAnnotationsCount: number;
      } | null;
      escalations: ReadonlyArray<{
        id: string;
        evidenceId: string;
        severity: string;
        status: string;
        createdAt: string;
      }>;
    };
    governance: {
      status: SectionStatus;
      caseHolds: ReadonlyArray<{
        id: string;
        title: string;
        status: string;
        placedAtUtc: string;
        releasedAtUtc: string | null;
      }>;
      evidenceHolds: ReadonlyArray<{
        id: string;
        evidenceId: string;
        status: string;
        createdAt: string;
      }>;
      auditReadinessScore: number | null;
      blockerCount: number;
    };
    custodyAndIntegrity: {
      status: SectionStatus;
      lifecycleStateCounts: ReadonlyArray<{ lifecycleState: string; count: number }>;
      verificationStatusCounts: ReadonlyArray<{
        verificationStatus: string;
        count: number;
      }>;
      integritySnapshots: ReadonlyArray<{
        evidenceId: string;
        overallStatus: string;
        reasonCodes: ReadonlyArray<string>;
      }>;
      custodyEventTotals: { eventsLast30d: number };
    };
    timeline: {
      status: SectionStatus;
      items: ReadonlyArray<{
        id: string;
        family: string;
        eventType: string;
        severity: string;
        occurredAtUtc: string;
        summary: string;
        evidenceId: string | null;
      }>;
    };
    notes: {
      status: SectionStatus;
      /** PRO-K1-07 — the case's comment count; caseComments is the newest 25. Absent on an older API. */
      caseCommentsTotal?: number;
      caseCommentsTruncated?: boolean;
      /** PRO-K1-07 — cursor for GET /v1/cases/:id/comments (older notes); null on the last page, absent on an older API. */
      caseCommentsNextCursor?: string | null;
      caseComments: ReadonlyArray<{
        id: string;
        authorUserId: string;
        body: string;
        visibility: string;
        createdAt: string;
        resolvedAtUtc: string | null;
      }>;
      unresolvedReviewerComments: ReadonlyArray<{
        id: string;
        evidenceId: string;
        createdAt: string;
      }>;
      unresolvedAnnotations: ReadonlyArray<{
        id: string;
        evidenceId: string;
        createdAt: string;
      }>;
    };
    deliverables: {
      status: SectionStatus;
      reports: ReadonlyArray<{
        id: string;
        evidenceId: string;
        version: number;
        generatedAtUtc: string | null;
      }>;
      packages: ReadonlyArray<{
        id: string;
        evidenceId: string;
        version: number;
        generatedAtUtc: string | null;
      }>;
      externalReviewLinks: ReadonlyArray<{
        id: string;
        evidenceId: string;
        viewerType: string;
        createdAt: string;
      }>;
      counts: {
        reportsReady: number;
        packagesReady: number;
        deliverablesPending: number;
      };
    };
  };
  assignments: ReadonlyArray<{
    id: string;
    assignedToUserId: string;
    assignedByUserId: string;
    role: string;
    status: string;
    assignedAtUtc: string;
    removedAtUtc: string | null;
    note: string | null;
  }>;
  statusHistory: ReadonlyArray<{
    id: string;
    fromStatus: string | null;
    toStatus: string;
    changedByUserId: string;
    reason: string | null;
    changedAtUtc: string;
  }>;
};

// =============================================================================
// Tab catalog (bounded vocabulary)
// =============================================================================

type TabId =
  | "overview"
  | "evidence"
  | "timeline"
  | "graph"
  | "holds"
  | "decisions"
  | "risk"
  | "communications"
  | "assignments"
  | "access"
  | "siu"
  | "audit"
  | "export"
  // PRO-K1-09 — rename, status and deletion (the shared case Settings panel).
  | "settings";

const TABS: ReadonlyArray<{
  id: TabId;
  label: string;
  description: string;
}> = [
  { id: "overview", label: "Overview", description: "At-a-glance matter posture" },
  { id: "evidence", label: "Evidence", description: "Evidence operations" },
  { id: "timeline", label: "Timeline", description: "Operational chronology" },
  { id: "graph", label: "Graph", description: "Evidence relationships" },
  { id: "holds", label: "Holds", description: "Legal + retention holds" },
  {
    id: "decisions",
    label: "Decisions",
    description: "Review decision history",
  },
  { id: "risk", label: "Risk", description: "Operational risk surface" },
  {
    // Phase IA-cleanup — the tab id stays "communications" (pinned by
    // phase-c1 contract tests + URL hash routing). The visible label
    // is reframed to "Discussion & Activity" because the tab actually
    // surfaces aggregated discussion threads (from /v1/cases/:id/
    // discussion-threads), case-level comments, reviewer comments,
    // and unresolved evidence annotations — all of which read more
    // honestly as "discussion + activity" than as "communications".
    // This is the post-/collaboration case-discussion surface.
    id: "communications",
    label: "Discussion & Activity",
    description: "Discussion threads, comments, and activity",
  },
  {
    id: "assignments",
    label: "Assignments",
    description: "Ownership + escalation routing",
  },
  { id: "access", label: "Access", description: "Who can open this case" },
  // Phase Final-Closure-Verification — SIU tab. Hosts the canonical
  // `SiuPanel` (profile, checklist, indicators, follow-ups, saved
  // views, export preflight). The component was orphaned prior to
  // this mount despite a fully-wired backend at /v1/cases/:id/siu-*.
  {
    // Phase IA-self-serve-completion — "SIU" (Special Investigation
    // Unit) was an opaque acronym for lawyers / journalists. Renamed
    // to plain-language "Investigation profile". The tab id stays
    // `siu` so the keyboard shortcut (`g i`) and the underlying
    // SiuPanel + /v1/cases/:id/siu-* endpoints are unchanged.
    id: "siu",
    label: "Investigation profile",
    description: "Profile · checklist · indicators · export",
  },
  { id: "audit", label: "Audit", description: "Operational traceability" },
  { id: "export", label: "Export", description: "Report + Package readiness" },
  { id: "settings", label: "Settings", description: "Rename, status and deletion" },
];

// =============================================================================
// D56 — breadcrumb scope crumb
// =============================================================================

// The leading breadcrumb crumb: case-scope-label.ts (shared with SimpleCaseDetail, AUD-0062).
export { resolveCaseScopeLabel } from "./case-scope-label";
import { resolveCaseScopeLabel } from "./case-scope-label";

// =============================================================================
// Component
// =============================================================================

export function MatterWorkspace({
  caseId,
  onOpenEvidence,
}: {
  caseId: string;
  /** Open an evidence detail page from a Matter Workspace row. */
  onOpenEvidence?: (evidenceId: string) => void;
}) {
  const expansionCopy = useExpansionCopy();
  const [envelope, setEnvelope] = useState<MatterEnvelope | null>(null);
  const platformEnvelope = usePlatformContext().envelope;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabId>("overview");
  // PRO-K1-09 — the cases row menu deep-links Rename / Change status to
  // ?tab=settings (Rename adds focus=name); read once after mount.
  const [focusName, setFocusName] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const search = new URLSearchParams(window.location.search);
    const requested = search.get("tab");
    if (requested && TABS.some((t) => t.id === requested)) setActiveTab(requested as TabId);
    if (requested === "settings" && search.get("focus") === "name") setFocusName(true);
  }, []);
  const router = useRouter();
  const { addToast } = useToast();
  // Phase G2 (C1.3) — per-tab filter input. One bounded string the
  // tab function components consume to filter their rows client-side.
  // Server-side filtering is unnecessary because each envelope
  // section already arrives bounded ≤25 rows from the Phase 32.8D
  // aggregator.
  const [filterText, setFilterText] = useState("");
  const filterInputRef = useRef<HTMLInputElement | null>(null);
  // Phase G2 (C1.5) — `g`-prefixed two-key sequence handling so
  // operators can jump tabs via `g + e`, `g + t`, etc. The buffer
  // resets after ~1 second of inactivity.
  const goPrefixRef = useRef<{ pending: boolean; timeout: number | null }>({
    pending: false,
    timeout: null,
  });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = (await apiFetch(
        `/v1/cases/${encodeURIComponent(caseId)}/matter-workspace`,
        { method: "GET" },
      )) as MatterEnvelope;
      setEnvelope(result);
    } catch (err) {
      const e = err as { message?: string; statusCode?: number };
      setError(toSafeUserError(e, { message: "Matter workspace unavailable." }).message);
    } finally {
      setLoading(false);
    }
  }, [caseId]);

  useEffect(() => {
    void load();
  }, [load]);

  // ---------------------------------------------------------------------------
  // Evidence links — POST / DELETE /v1/cases/:id/evidence-links. Every change
  // is confirmed by rereading the matter envelope (without dropping the page
  // into its loading state) before success is announced.
  // ---------------------------------------------------------------------------
  const { confirm } = useConfirmAction();
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [linkBusyId, setLinkBusyId] = useState<string | null>(null);
  const [linkNotice, setLinkNotice] = useState("");
  const [linkError, setLinkError] = useState("");
  const [linkUnconfirmed, setLinkUnconfirmed] = useState(false);
  const linkFeedbackRef = useRef<HTMLDivElement | null>(null);

  const rereadEnvelope = useCallback(async (): Promise<MatterEnvelope> => {
    const fresh = (await apiFetch(
      `/v1/cases/${encodeURIComponent(caseId)}/matter-workspace`,
      { method: "GET" },
    )) as MatterEnvelope;
    setEnvelope(fresh);
    setLinkUnconfirmed(false);
    return fresh;
  }, [caseId]);

  const linkEvidence = useCallback(
    async (input: {
      evidenceId: string;
      role: EvidenceLinkRole;
      reason: string | null;
    }): Promise<{ ok: boolean }> => {
      setLinkNotice("");
      setLinkError("");
      let written = false;
      try {
        await apiFetch(
          `/v1/cases/${encodeURIComponent(caseId)}/evidence-links`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              evidenceId: input.evidenceId,
              role: input.role,
              // The route accepts a non-empty reason or none at all.
              ...(input.reason ? { reason: input.reason } : {}),
            }),
          },
        );
        written = true;
        const fresh = await rereadEnvelope();
        const row = fresh.sections.evidence.items.find(
          (item) => item.id === input.evidenceId,
        );
        if (row) {
          setLinkNotice(
            `Evidence linked as ${identifierLabel(row.linkRole ?? input.role).toLowerCase()}. The matter was reloaded.`,
          );
        } else {
          setLinkError(
            "The link was accepted, but the reloaded matter does not list the evidence. Reload the page before linking again.",
          );
        }
        setActiveTab("evidence");
        return { ok: true };
      } catch (err) {
        if (written) {
          setLinkUnconfirmed(true);
          setLinkError(
            "The link was sent, but the matter could not be reloaded to confirm it. Reload the page before making another change.",
          );
          return { ok: true };
        }
        const code = (err as { code?: unknown } | null)?.code;
        setLinkError(
          code === "evidence_link_exists"
            ? "This evidence is already linked to the matter."
            : toSafeUserError(err, { message: "The evidence could not be linked." }).message,
        );
        return { ok: false };
      } finally {
        linkFeedbackRef.current?.focus();
      }
    },
    [caseId, rereadEnvelope],
  );

  const unlinkEvidence = useCallback(
    async (row: { linkId: string; title: string }) => {
      if (linkBusyId) return;
      setLinkNotice("");
      setLinkError("");
      const ok = await confirm({
        title: expansionCopy.text("Unlink this evidence from the matter?"),
        description: expansionCopy.text(`"${row.title}" is removed from this matter only. The evidence record itself, its custody history and its outputs are kept.`),
        confirmLabel: expansionCopy.text("Unlink evidence"),
        tone: "danger",
      });
      if (!ok) return;
      setLinkBusyId(row.linkId);
      let written = false;
      try {
        await apiFetch(
          `/v1/cases/${encodeURIComponent(caseId)}/evidence-links/${encodeURIComponent(row.linkId)}`,
          { method: "DELETE" },
        );
        written = true;
        const fresh = await rereadEnvelope();
        if (fresh.sections.evidence.items.some((item) => item.linkId === row.linkId)) {
          setLinkError(
            "The unlink was accepted, but the reloaded matter still lists the evidence. Reload the page before trying again.",
          );
        } else {
          setLinkNotice("Evidence unlinked from the matter. The matter was reloaded.");
        }
      } catch (err) {
        if (written) {
          setLinkUnconfirmed(true);
          setLinkError(
            "The unlink was sent, but the matter could not be reloaded to confirm it. Reload the page before making another change.",
          );
        } else {
          setLinkError(
            toSafeUserError(err, { message: "The evidence could not be unlinked." }).message,
          );
        }
      } finally {
        setLinkBusyId(null);
        linkFeedbackRef.current?.focus();
      }
    },
    [caseId, confirm, linkBusyId, rereadEnvelope, expansionCopy],
  );

  // Phase G2 (C1.5) — Matter Workspace keyboard shortcuts. Handler
  // mounts on the document but ignores events whose target is an
  // input/textarea/contenteditable element so we never steal text
  // composition (search input, discussion composer, etc.).
  useEffect(() => {
    function isEditableTarget(t: EventTarget | null): boolean {
      if (!t || !(t instanceof HTMLElement)) return false;
      const tag = t.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
        return true;
      }
      if (t.isContentEditable) return true;
      return false;
    }

    function clearGoPrefix() {
      goPrefixRef.current.pending = false;
      if (goPrefixRef.current.timeout != null) {
        window.clearTimeout(goPrefixRef.current.timeout);
        goPrefixRef.current.timeout = null;
      }
    }

    function handler(e: KeyboardEvent) {
      if (isEditableTarget(e.target)) return;

      // Escape clears the pending `g` prefix and the filter input.
      if (e.key === "Escape") {
        clearGoPrefix();
        if (filterText.length > 0) {
          e.preventDefault();
          setFilterText("");
        }
        return;
      }

      // `/` focuses the active tab's filter input. Browsers usually
      // surface their own find on the unmodified key, so this is
      // only honored when no modifier is held.
      if (
        e.key === "/" &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.shiftKey
      ) {
        e.preventDefault();
        filterInputRef.current?.focus();
        return;
      }

      // `g`-prefixed tab jumps. After pressing `g`, the next key
      // selects the tab (e for evidence, t for timeline, etc.).
      if (goPrefixRef.current.pending) {
        const map: Record<string, TabId> = {
          o: "overview",
          e: "evidence",
          t: "timeline",
          g: "graph",
          h: "holds",
          d: "decisions",
          r: "risk",
          c: "communications",
          n: "assignments",
          a: "audit",
          x: "export",
        };
        const next = map[e.key.toLowerCase()];
        clearGoPrefix();
        if (next) {
          e.preventDefault();
          setActiveTab(next);
        }
        return;
      }
      if (e.key === "g" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        goPrefixRef.current.pending = true;
        goPrefixRef.current.timeout = window.setTimeout(clearGoPrefix, 1200);
        return;
      }
    }

    document.addEventListener("keydown", handler);
    return () => {
      document.removeEventListener("keydown", handler);
      clearGoPrefix();
    };
  }, [filterText.length]);

  const sectionStatus = useMemo<Record<TabId, SectionStatus>>(() => {
    if (!envelope) {
      return {
        overview: "ok",
        evidence: "ok",
        timeline: "ok",
        graph: "ok",
        holds: "ok",
        decisions: "ok",
        risk: "ok",
        communications: "ok",
        assignments: "ok",
        access: "ok",
        // Final Closure Remediation Part J — SIU tab status defaults
        // to "ok"; the SiuPanel manages its own load/empty/error
        // states independently of the matter envelope.
        siu: "ok",
        audit: "ok",
        export: "ok",
        settings: "ok",
      };
    }
    return {
      overview: envelope.sections.commandSummary.status,
      evidence: envelope.sections.evidence.status,
      timeline: envelope.sections.timeline.status,
      graph: envelope.sections.relationships.status,
      holds: envelope.sections.governance.status,
      decisions: envelope.sections.workflows.status,
      risk: envelope.risk.status,
      communications: envelope.sections.notes.status,
      assignments: envelope.assignments.length > 0 ? "ok" : "not_applicable",
      // The Access tab reads its own list and states its own load failure.
      access: "ok",
      // Final Closure Remediation Part J — SIU section is not part of
      // the canonical matter envelope; the SiuPanel manages its own
      // state. Default to "ok" so it doesn't render a degradation chip
      // on the tab strip.
      siu: "ok",
      settings: "ok",
      audit: envelope.sections.custodyAndIntegrity.status,
      export: envelope.sections.deliverables.status,
    };
  }, [envelope]);

  if (loading) {
    return (
      <PageShell width="full" className="cc-page matter-workspace matter-workspace--loading">
        <div className="app-panel app-panel__body">
          <p className="app-visually-hidden">{expansionCopy.text("Loading matter workspace…")}</p>
          <div
            className="case-detail-skel"
            role="status"
            aria-live="polite"
            aria-label={expansionCopy.text("Loading matter workspace")}
          >
            <span className="app-skeleton case-detail-skel-bar" />
            <span className="app-skeleton case-detail-skel-bar" />
            <span className="app-skeleton case-detail-skel-bar" />
            <span className="app-skeleton case-detail-skel-bar" />
          </div>
        </div>
      </PageShell>
    );
  }

  if (error || !envelope) {
    return (
      <PageShell width="full" className="cc-page matter-workspace matter-workspace--error">
        <div className="app-empty" data-tone="danger" role="alert">
          <strong>{expansionCopy.text("Matter workspace unavailable")}</strong>
          <p>{expansionCopy.text(error ?? "Matter workspace unavailable.")}</p>
        </div>
      </PageShell>
    );
  }

  const scopeLabel = resolveCaseScopeLabel(envelope.case.teamId, platformEnvelope);

  // The server keys its disabled reasons by camel-cased action name
  // (matter-workspace.service.ts `viewer.disabledReasons`).
  const canLinkEvidence =
    envelope.viewer.canLinkEvidence === true && !linkUnconfirmed;
  const linkDisabledReason = linkUnconfirmed
    ? "Reload the page to confirm the last evidence change before making another."
    : envelope.viewer.canLinkEvidence === true
      ? undefined
      : envelope.viewer.disabledReasons?.["linkEvidence"] ??
        "Your role on this case does not allow linking evidence.";
  const canUnlinkEvidence =
    envelope.viewer.canUnlinkEvidence === true && !linkUnconfirmed;
  const unlinkDisabledReason = linkUnconfirmed
    ? linkDisabledReason
    : envelope.viewer.canUnlinkEvidence === true
      ? undefined
      : envelope.viewer.disabledReasons?.["unlinkEvidence"] ??
        "Your role on this case does not allow unlinking evidence.";

  // PRO-K1-09 — the Settings tab is offered when the server's per-case viewer
  // projection allows at least one of its actions (rename, status, delete), the
  // same flags the simple case page's Settings tab reads. Otherwise it is
  // absent; the routes refuse a forced request either way.
  const settingsViewer = {
    ...envelope.viewer,
    disabledReasons: envelope.viewer.disabledReasons ?? {},
  } as unknown as MatterWorkspaceEnvelope["viewer"];
  const caseSettingsOffered =
    (settingsViewer.canRename ?? settingsViewer.canMutate) === true ||
    settingsViewer.canChangeStatus === true ||
    (settingsViewer.canDelete ?? settingsViewer.canManage) === true;
  const visibleTabs = caseSettingsOffered ? TABS : TABS.filter((t) => t.id !== "settings");

  return (
    <PageShell
      width="full"
      className="cc-page matter-workspace"
      data-active-tab={activeTab}
    >
      {/* UNIVERSAL CASE HEADER — the SAME `CaseDetailHeader` the Personal /
          Small-Business branch renders, so breadcrumb, title, status badge,
          metadata row, Case ID + copy and the primary action are identical in
          anatomy, order and authority. Only the CONTENT differs: the scope
          crumb names the organization/team, and the enterprise-only presence
          chip + priority ride in `extraMeta`. */}
      <CaseDetailHeader
        testIdPrefix="matter"
        caseDetail={envelope.case}
        evidenceCount={envelope.sections.evidence.items.length}
        isReloading={false}
        canLinkEvidence={canLinkEvidence}
        linkEvidenceDisabledReason={linkDisabledReason ?? null}
        onAddEvidence={() => {
          setActiveTab("evidence");
          setLinkModalOpen(true);
        }}
        scopeLabel={scopeLabel}
        primaryActionLabel="Add evidence"
        extraMeta={
          <>
            <span className="case-detail-meta-item">
              <span className="case-detail-dot" aria-hidden />
              <span data-matter-case-priority>{expansionCopy.text("Priority ")}{expansionCopy.text(identifierLabel(envelope.case.priority))}
              </span>
            </span>
            {/* Phase G3.1 — polling-based presence chip. Workspace +
                resource-id scoped server-side. Bounded payload — only
                {userId, displayName, lastSeenAtUtc} per viewer. */}
            <PresenceIndicator
              teamId={envelope.case.teamId ?? null}
              resourceKind="matter"
              resourceId={envelope.case.id}
            />
          </>
        }
        secondaryActions={
          /* Phase 14 — deep link into the canonical /search surface scoped to
             this case. Moved out of the route file (where it was an inline
             hex-coloured pill) onto the canonical secondary action. */
          <Link
            href={`/search?caseId=${encodeURIComponent(envelope.case.id)}`}
            className="app-secondary-action"
            data-cases-detail-search-pivot
          >
            <Search size={16} strokeWidth={1.9} aria-hidden="true" />{expansionCopy.text("View evidence in Search")}</Link>
        }
      />
      {/* CANONICAL TABS — `.app-tabs` / `.app-tab`, the same strip the
          Personal branch renders. Enterprise keeps its twelve sections and its
          per-section degraded signal; the signal now rides the canonical
          `.app-tab__count` slot instead of a bespoke two-line button. Tab ids,
          `data-tab-id`, `data-section-status` and the keyboard shortcuts are
          unchanged. */}
      <nav
        className="app-tabs app-tabs--wrap"
        role="tablist"
        aria-label={expansionCopy.text("Case sections")}
        data-matter-case-tabs
      >
        {expansionCopy.text(visibleTabs.map((tab) => {
          const status = sectionStatus[tab.id];
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              className={isActive ? "app-tab is-active" : "app-tab"}
              data-section-status={status}
              data-tab-id={tab.id}
              title={expansionCopy.text(tab.description)}
              onClick={() => setActiveTab(tab.id)}
            >
              {expansionCopy.text(tab.label)}
              {expansionCopy.text(status === "degraded" ? (
                <span
                  className="app-tab__count"
                  data-matter-tab-degraded
                  title={expansionCopy.text("This section is degraded")}
                >{expansionCopy.text("!")}</span>
              ) : null)}
            </button>
          );
        }))}
      </nav>

      {/* Phase G2 (C1.3 + C1.5) — per-tab filter input + keyboard
          shortcut help. The filter is suppressed on the Overview /
          Graph / Risk tabs where it does not apply. */}
      {expansionCopy.text(activeTab !== "overview" &&
      activeTab !== "graph" &&
      activeTab !== "risk" &&
      activeTab !== "access" ? (
        <div
          className="app-search-field app-search-field--block"
          data-matter-filter-row
        >
          <span className="app-search-icon" aria-hidden="true">
            <Search size={16} strokeWidth={1.9} />
          </span>
          <label htmlFor="matter-workspace-filter" className="app-visually-hidden">{expansionCopy.text("Filter ")}{activeTab}
          </label>
          <input
            id="matter-workspace-filter"
            ref={filterInputRef}
            data-matter-filter-input
            className="app-search-input"
            type="search"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder={expansionCopy.text(`Filter ${activeTab}… ( / to focus, Esc to clear)`)}
          />
          <span
            data-matter-keyboard-hint
            className="app-chip"
            title={expansionCopy.text("g + letter to jump tabs (g+e Evidence, g+t Timeline, g+a Audit, g+x Export). / to filter. Esc to clear.")}
          >{expansionCopy.text("g+key · / filter · Esc")}</span>
        </div>
      ) : null)}

      <div className="case-detail-split-main" data-matter-workspace-body>
        {expansionCopy.text(activeTab === "overview" ? (
          <>
            <OverviewTab envelope={envelope} />
            {/*
              WHICH TEAM IS ON THIS CASE.

              A Collaboration Team could be made responsible for this case
              since the assignment model shipped, and this page could not say
              so — nothing outside the collaboration module read that table.
              This is a READ of the same authority the group's Work tab lists;
              no second assignment model, and no access is granted by it.

              It sits beside the individual `CaseAssignment` roles on the
              Assignments tab rather than replacing them: a person's ROLE on a
              case and the operational UNIT carrying it are different
              questions.
            */}
            <TeamResponsibilityPanel
              targetType="CASE"
              targetId={envelope.case.id}
            />
          </>
        ) : null)}
        {expansionCopy.text(activeTab === "evidence" ? (
          <EvidenceTab
            envelope={envelope}
            onOpenEvidence={onOpenEvidence}
            filterText={filterText}
            links={{
              canLink: canLinkEvidence,
              linkDisabledReason,
              canUnlink: canUnlinkEvidence,
              unlinkDisabledReason,
              busyLinkId: linkBusyId,
              onLink: () => setLinkModalOpen(true),
              onUnlink: (row) => void unlinkEvidence(row),
            }}
          />
        ) : null)}
        <div
          ref={linkFeedbackRef}
          tabIndex={-1}
          className="case-detail-stack"
          data-matter-evidence-link-feedback
        >
          {expansionCopy.text(linkNotice ? (
            <p className="app-alert app-alert--ok" role="status">
              {linkNotice}
            </p>
          ) : null)}
          {expansionCopy.text(linkError ? (
            <p className="app-alert app-alert--danger" role="alert">
              {linkError}
            </p>
          ) : null)}
        </div>
        <EvidenceLinkModal
          open={linkModalOpen && canLinkEvidence}
          caseId={caseId}
          onClose={() => setLinkModalOpen(false)}
          onSubmit={linkEvidence}
        />
        {expansionCopy.text(activeTab === "timeline" ? (
          <TimelineTab envelope={envelope} filterText={filterText} />
        ) : null)}
        {expansionCopy.text(activeTab === "graph" ? <GraphTab envelope={envelope} /> : null)}
        {expansionCopy.text(activeTab === "holds" ? (
          <HoldsTab envelope={envelope} filterText={filterText} />
        ) : null)}
        {expansionCopy.text(activeTab === "decisions" ? (
          <DecisionsTab envelope={envelope} filterText={filterText} />
        ) : null)}
        {expansionCopy.text(activeTab === "risk" ? <RiskTab envelope={envelope} /> : null)}
        {expansionCopy.text(activeTab === "communications" ? (
          <CommunicationsTab envelope={envelope} filterText={filterText} />
        ) : null)}
        {expansionCopy.text(activeTab === "assignments" ? (
          <AssignmentsTab
            envelope={envelope}
            filterText={filterText}
            caseId={caseId}
            onChanged={() => void load()}
          />
        ) : null)}
        {expansionCopy.text(activeTab === "access" ? (
          <MatterAccessTab
            caseId={caseId}
            teamId={envelope.case.teamId}
            caseOwnerUserId={envelope.case.ownerUserId}
            viewer={envelope.viewer}
          />
        ) : null)}
        {expansionCopy.text(activeTab === "siu" ? (
          <div className="case-detail-split-main" data-cc-matter-siu-tab>
            <SiuPanel
              caseId={envelope.case.id}
              teamId={envelope.case.teamId}
              evidenceOptions={envelope.sections.evidence.items.map((row) => ({
                id: row.id,
                label: evidenceRowTitle(row),
              }))}
            />
            {/* PHASE 12 — VERTICAL B. Saved views + intake templates +
                the worklist they drive. Mounted alongside the per-case
                profile so an investigator can pivot from this claim to
                every claim matching the same operational condition. */}
            <SiuWorklistPanel teamId={envelope.case.teamId ?? null} />
          </div>
        ) : null)}
        {expansionCopy.text(activeTab === "audit" ? (
          <AuditTab envelope={envelope} filterText={filterText} />
        ) : null)}
        {expansionCopy.text(activeTab === "export" ? (
          <ExportTab envelope={envelope} filterText={filterText} />
        ) : null)}
        {expansionCopy.text(activeTab === "settings" && caseSettingsOffered ? (
          // PRO-K1-09 — the same Settings panel the simple case page uses;
          // access has its own tab here.
          <SettingsTab
            caseId={caseId}
            caseDetail={envelope.case as unknown as MatterWorkspaceCaseHeader}
            evidenceCount={envelope.sections.commandSummary.data?.linkedEvidenceCount ?? envelope.sections.evidence.items.length}
            viewer={settingsViewer as MatterWorkspaceEnvelope["viewer"]}
            onReload={async () => {
              await rereadEnvelope();
            }}
            onDeleted={() => router.push("/cases")}
            addToast={addToast}
            confirm={confirm}
            focusName={focusName}
            showAccess={false}
          />
        ) : null)}
      </div>
    </PageShell>
  );
}

// =============================================================================
// Tabs
// =============================================================================

function OverviewTab({ envelope }: { envelope: MatterEnvelope }) {
  const expansionCopy = useExpansionCopy();
  const s = envelope.sections.commandSummary.data;
  if (!s) {
    // Phase IA-self-serve-completion — rewrote degraded-state copy to
    // drop the internal store names in favour of plain language.
    // Other tabs still render even when this summary is unavailable.
    return (
      <EmptyState
        title={expansionCopy.text("Case summary unavailable")}
        body={expansionCopy.text("The case summary couldn't load. Other tabs may still work. Try reloading the page; if this section stays empty, the case summary data may be temporarily unavailable.")}
      />
    );
  }
  // Phase Final-Hidden-Feature-Surfacing — CaseRiskSnapshot panel.
  // Renders the most recent risk row from `/v1/cases/:id/risk` so
  // operators see the durable risk score + reason codes directly on
  // the matter overview tab, not just inside the command center.
  const _caseId = envelope.case.id;
  // Phase G2 (G1.1) — derive matter-level governance summary inputs
  // from the existing envelope sections. The summary is a deterministic
  // projection — no extra fetches.
  const gov = envelope.sections.governance;
  const totalHolds =
    (gov.caseHolds?.length ?? 0) + (gov.evidenceHolds?.length ?? 0);
  return (
    <div data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="app-panel app-panel__body case-detail-stack">
      <Grid>
        <Tile label={expansionCopy.text("Linked evidence")} value={s.linkedEvidenceCount} />
        <Tile label={expansionCopy.text("Recently linked")} value={s.recentlyLinkedCount} />
        <Tile label={expansionCopy.text("Active case holds")} value={s.activeCaseHoldsCount} />
        <Tile
          label={expansionCopy.text("Affected evidence holds")}
          value={s.affectedEvidenceHoldsCount}
        />
        <Tile label={expansionCopy.text("Pending review")} value={s.pendingReviewCount} />
        <Tile
          label={expansionCopy.text("Open escalations")}
          value={s.openEscalationsCount}
          tone={s.openEscalationsCount > 0 ? "warning" : "neutral"}
        />
        <Tile label={expansionCopy.text("Active assignments")} value={s.activeAssignmentCount} />
      </Grid>

      {/* Phase G2 (G1.1) — matter-level governance summary. Aggregates
          hold counts + retention + lifecycle posture without fetching
          extra data. */}
      <div>
        <GovernanceSummary
          variant="matter"
          activeHoldCount={totalHolds}
          hasActiveDestructionReview={
            (gov.evidenceHolds?.length ?? 0) > 0 &&
            envelope.sections.custodyAndIntegrity.integritySnapshots.length > 0
          }
        />
      </div>

      <p className="app-hint">{expansionCopy.text("Sampled ")}{expansionCopy.text(formatRelative(envelope.generatedAt))}{expansionCopy.text(". Drill into individual tabs for the underlying records.")}</p>

      {/* Phase Final-Hidden-Feature-Surfacing — durable matter risk
          snapshot. Real backend; bounded; loading/empty/error states. */}
      <div>
        <CaseRiskPanel caseId={_caseId} />
      </div>
    </div>
  );
}

type MatterEvidenceRequestRow = {
  id: string;
  title: string;
  status: string;
  priority: string;
  requestType: string;
  dueAtUtc: string | null;
  sentAtUtc: string | null;
  completion: {
    requiredTotal: number;
    requiredFulfilled: number;
    optionalTotal: number;
    optionalFulfilled: number;
    completionPercent: number;
    reviewReady: boolean;
    needsMoreInfo: boolean;
  };
};

type MatterEvidenceRequestsEnvelope = {
  caseId: string;
  teamId: string | null;
  requests: ReadonlyArray<MatterEvidenceRequestRow>;
  counts: {
    total: number;
    open: number;
    sent: number;
    inProgress: number;
    needsMoreInfo: number;
    fulfilled: number;
    closed: number;
  };
};

// Phase G2 (C1.3) — case-insensitive substring filter helper. The
// caller passes a free-form `filterText` and a `text(item)` projection;
// rows whose projection contains the filter (case-insensitive) are
// retained. Empty filter is a no-op (all rows pass).
function matchesFilter<T>(
  items: ReadonlyArray<T>,
  filterText: string,
  text: (item: T) => string,
): ReadonlyArray<T> {
  const q = filterText.trim().toLowerCase();
  if (q.length === 0) return items;
  return items.filter((item) => text(item).toLowerCase().includes(q));
}

type EvidenceLinkControls = {
  canLink: boolean;
  linkDisabledReason: string | undefined;
  canUnlink: boolean;
  unlinkDisabledReason: string | undefined;
  busyLinkId: string | null;
  onLink: () => void;
  onUnlink: (row: { linkId: string; title: string }) => void;
};

function LinkEvidenceButton({ links }: { links: EvidenceLinkControls }) {
  const expansionCopy = useExpansionCopy();
  return (
    <Button
      variant="secondary"
      size="sm"
      onClick={links.onLink}
      disabled={!links.canLink}
      disabledReason={links.linkDisabledReason}
      data-matter-evidence-link-open
    >{expansionCopy.text("Link evidence")}</Button>
  );
}

function EvidenceTab({
  envelope,
  onOpenEvidence,
  filterText = "",
  links,
}: {
  envelope: MatterEnvelope;
  onOpenEvidence?: (evidenceId: string) => void;
  filterText?: string;
  links: EvidenceLinkControls;
}) {
  const expansionCopy = useExpansionCopy();
  const ev = envelope.sections.evidence;

  // Phase C3 — surface the matter's evidence requests above the
  // linked-evidence table so reviewers can see intake readiness at
  // a glance and drill into the per-request inspector.
  const [requests, setRequests] = useState<
    MatterEvidenceRequestsEnvelope | { error: string } | null
  >(null);
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const data = (await apiFetch(
          `/v1/cases/${encodeURIComponent(envelope.case.id)}/evidence-requests`,
        )) as MatterEvidenceRequestsEnvelope;
        if (alive) setRequests(data);
      } catch (err) {
        const e = err as { message?: string };
        if (alive)
          setRequests({ error: toSafeUserError(e, { message: "Could not load requests." }).message });
      }
    })();
    return () => {
      alive = false;
    };
  }, [envelope.case.id]);

  const requestRows =
    requests && !("error" in requests) ? requests.requests : [];
  const requestCounts =
    requests && !("error" in requests) ? requests.counts : null;

  if (ev.items.length === 0 && requestRows.length === 0) {
    return (
      <div className="case-detail-stack">
        <EmptyState
          title={expansionCopy.text("No evidence linked yet")}
          body={expansionCopy.text("Link workspace evidence to this matter, or issue an Evidence Request via the intake operations surface. Evidence linked here forms the operational basis for review, hold, and export decisions.")}
        />
        <LinkEvidenceButton links={links} />
      </div>
    );
  }
  return (
    <div data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="app-panel app-panel__body case-detail-stack">
      {/* Phase C3 — Evidence Requests sub-section. Bounded surfacing
          of operational intake readiness for this matter. */}
      <h3>{expansionCopy.text("Evidence requests (")}{requestRows.length}
        {expansionCopy.text(requestCounts && requestCounts.needsMoreInfo > 0
          ? ` · ${requestCounts.needsMoreInfo} needs more info`
          : "")}{expansionCopy.text(")")}</h3>
      {requests && "error" in requests ? (
        <p className="app-hint">{requests.error}</p>
      ) : !requests ? (
        <p className="app-hint">{expansionCopy.text("Loading requests…")}</p>
      ) : requestRows.length === 0 ? (
        <p className="app-hint">{expansionCopy.text("No evidence requests for this matter. Issue a request from the intake operations surface to drive structured evidence collection.")}</p>
      ) : (
        <ul data-matter-evidence-requests>
          {requestRows.slice(0, 25).map((r) => (
            <li
              key={r.id}
              data-matter-evidence-request={r.id}
              data-request-status={r.status}
              data-request-review-ready={r.completion.reviewReady ? "true" : "false"}
              data-request-needs-more-info={r.completion.needsMoreInfo ? "true" : "false"}
            >
              <a href={`/evidence-requests/${encodeURIComponent(r.id)}`}>
                <strong>{r.title}</strong>
              </a>
              <span>
                {expansionCopy.text(" · ")}
                {expansionCopy.text(identifierLabel(r.status))}
                {expansionCopy.text(" · ")}
                {r.completion.requiredFulfilled}{expansionCopy.text("/")}{r.completion.requiredTotal}{expansionCopy.text(" ")}{expansionCopy.text("required")}{expansionCopy.text(" · ")}
                {r.completion.completionPercent}{expansionCopy.text("% complete")}{expansionCopy.text(r.completion.needsMoreInfo ? " · needs more info" : "")}
                {expansionCopy.text(r.completion.reviewReady ? " · review-ready" : "")}
              </span>
            </li>
          ))}
        </ul>
      )}

      {/* Existing C1 linked-evidence table. */}
      <h3>{expansionCopy.text("Linked evidence (")}{expansionCopy.text(typeof (ev as { totalCount?: number }).totalCount === "number" ? (ev as { totalCount?: number }).totalCount : ev.items.length)}{expansionCopy.text(")")}</h3>
      {expansionCopy.text((ev as { truncated?: boolean }).truncated ? (
        // PRO-K1-07 — the board shows the newest records; the count above is
        // the case's, and the rest are reachable through Search.
        <p className="app-hint" role="status" data-matter-evidence-truncated>{expansionCopy.text("Showing the newest ")}{ev.items.length}{expansionCopy.text(". ")}<Link href={`/search?caseId=${encodeURIComponent(envelope.case.id)}`}>{expansionCopy.text("See every record of this case in Search")}</Link>
        </p>
      ) : null)}
      <LinkEvidenceButton links={links} />
      {ev.items.length === 0 ? (
        <p className="app-hint">{expansionCopy.text("No evidence linked yet. Use Link evidence to choose workspace evidence for this matter.")}</p>
      ) : (
        <div className="app-table-surface">
        <table className="app-table" role="grid">
          <thead>
            <tr>
              <th>{expansionCopy.text("Title")}</th>
              <th>{expansionCopy.text("Type")}</th>
              <th>{expansionCopy.text("Status")}</th>
              <th>{expansionCopy.text("Verification")}</th>
              <th>{expansionCopy.text("Lifecycle")}</th>
              <th>{expansionCopy.text("Link role")}</th>
              <th>{expansionCopy.text("Artifacts")}</th>
              <th>
                <span className="app-visually-hidden">{expansionCopy.text("Actions")}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {matchesFilter(
              ev.items,
              filterText,
              (it) =>
                `${evidenceRowTitle(it)} ${it.type ?? ""} ${it.status ?? ""} ${it.verificationStatus ?? ""} ${it.lifecycleState ?? ""} ${it.linkRole ?? ""}`,
            ).map((it) => (
              <tr key={it.id} onClick={() => onOpenEvidence?.(it.id)}>
                {/* PRO-K1C-08 — a real link, so a keyboard or screen-reader
                    user can open the record; the row click stays a pointer
                    convenience. */}
                <td>
                  <Link
                    href={`/evidence/${encodeURIComponent(it.id)}`}
                    onClick={(event) => event.stopPropagation()}
                    data-matter-evidence-open={it.id}
                  >
                    {expansionCopy.text(evidenceRowTitle(it))}
                  </Link>
                </td>
                <td>{expansionCopy.text(identifierLabel(it.type))}</td>
                <td>{expansionCopy.text(identifierLabel(it.status))}</td>
                <td>{expansionCopy.text(it.verificationStatus ? identifierLabel(it.verificationStatus) : "—")}</td>
                <td>{expansionCopy.text(it.lifecycleState ? identifierLabel(it.lifecycleState) : "—")}</td>
                <td>{expansionCopy.text(it.linkRole ? identifierLabel(it.linkRole) : "—")}</td>
                <td>
                  {expansionCopy.text(it.reportReady ? "Report PDF" : "—")}
                  {expansionCopy.text(it.packageReady ? " · Verification Package ZIP" : "")}
                </td>
                <td onClick={(event) => event.stopPropagation()}>
                  {expansionCopy.text(it.linkId ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      loading={links.busyLinkId === it.linkId}
                      disabled={!links.canUnlink || links.busyLinkId !== null}
                      disabledReason={links.unlinkDisabledReason}
                      aria-label={expansionCopy.text(`Unlink ${evidenceRowTitle(it)}`)}
                      onClick={() =>
                        links.onUnlink({
                          linkId: it.linkId as string,
                          title: evidenceRowTitle(it),
                        })
                      }
                      data-matter-evidence-unlink={it.linkId}
                    >{expansionCopy.text("Unlink")}</Button>
                  ) : (
                    <span className="app-hint">{expansionCopy.text("Attached directly")}</span>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
    </div>
  );
}

function TimelineTab({
  envelope,
  filterText = "",
}: {
  envelope: MatterEnvelope;
  filterText?: string;
}) {
  const expansionCopy = useExpansionCopy();
  const tl = envelope.sections.timeline;
  if (tl.items.length === 0) {
    return (
      <EmptyState
        title={expansionCopy.text("No events recorded yet")}
        body={expansionCopy.text("Operational events appear here as evidence is linked, reviews progress, holds are placed, and exports are generated. The timeline orders events deterministically by occurrence time.")}
      />
    );
  }
  return (
    <ol data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="case-detail-rows">
      {expansionCopy.text(matchesFilter(
        tl.items,
        filterText,
        (e) => `${e.family} ${e.eventType} ${e.severity} ${e.summary}`,
      ).map((ev) => (
        <li
          key={ev.id}
          className="app-inner-surface case-detail-row"
          data-severity={ev.severity}
        >
          <div className="case-detail-row-main">
            <div className="case-detail-row-meta">
              <time dateTime={ev.occurredAtUtc}>
                {expansionCopy.text(formatRelative(ev.occurredAtUtc))}
              </time>
              <span className="app-chip">{ev.family}</span>
              <span className="app-chip">{expansionCopy.text(identifierLabel(ev.eventType))}</span>
            </div>
            <p className="app-hint">{ev.summary}</p>
          </div>
        </li>
      )))}
    </ol>
  );
}

function GraphTab({ envelope }: { envelope: MatterEnvelope }) {
  const expansionCopy = useExpansionCopy();
  const rel = envelope.sections.relationships;
  if (rel.relationships.length === 0 && rel.links.length === 0) {
    return (
      <EmptyState
        title={expansionCopy.text("No relationships mapped yet")}
        body={expansionCopy.text("The relationship graph is populated when reviewers explicitly link evidence (e.g., 'primary', 'supporting', 'derived') or when the analyzer detects similarity. Empty here means no relationships have been recorded — not that the underlying evidence is unrelated.")}
      />
    );
  }
  return (
    <div data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="app-panel app-panel__body case-detail-stack">
      <Grid>
        <Tile label={expansionCopy.text("Primary")} value={rel.counts.primary} />
        <Tile label={expansionCopy.text("Supporting")} value={rel.counts.supporting} />
        <Tile label={expansionCopy.text("Related")} value={rel.counts.related} />
        <Tile label={expansionCopy.text("Duplicate")} value={rel.counts.duplicate} />
        <Tile label={expansionCopy.text("Derived")} value={rel.counts.derived} />
        <Tile label={expansionCopy.text("Context")} value={rel.counts.context} />
      </Grid>
      <p className="app-hint">
        {rel.relationships.length}{expansionCopy.text(" relationships across ")}{rel.links.length}{expansionCopy.text(" ")}{expansionCopy.text("linked items. The interactive graph view lives in the Investigation Graph surface.")}</p>
    </div>
  );
}

function HoldsTab({
  envelope,
  filterText = "",
}: {
  envelope: MatterEnvelope;
  filterText?: string;
}) {
  const expansionCopy = useExpansionCopy();
  const gov = envelope.sections.governance;
  if (gov.caseHolds.length === 0 && gov.evidenceHolds.length === 0) {
    // Phase IA-self-serve-completion — dropped the references to
    // "governance surface" and "parent organization's retention
    // template" (both ENTERPRISE_ONLY surfaces) and to "step-up
    // required" jargon. Sensitive holds may still require an extra
    // confirmation, but that's surfaced inline when the user
    // attempts the action, not advertised in an empty state.
    return (
      <div className="app-panel app-panel__body case-detail-stack">
        <EmptyState
          title={expansionCopy.text("No holds active")}
          body={expansionCopy.text("No legal or retention holds apply to this case or its evidence. Place a hold when you need to stop records being deleted or destroyed.")}
        />
        {/* PHASE 12B CLUSTER 8 — ONE Legal-Hold surface. Placing and
            releasing holds happens in one place for every scope. */}
        <p className="app-hint">
          <a href="/evidence-lifecycle/legal-holds" data-legal-holds-link>{expansionCopy.text("Manage legal holds")}</a>
        </p>
      </div>
    );
  }
  // Phase G3.2 — per-tab filter wiring. Each row's projection composes
  // the strings the operator is likely to scan against.
  const filteredCaseHolds = matchesFilter(
    gov.caseHolds,
    filterText,
    (h) => `${h.title ?? ""} ${h.status ?? ""}`,
  );
  const filteredEvidenceHolds = matchesFilter(
    gov.evidenceHolds,
    filterText,
    (h) => `${h.evidenceId ?? ""} ${h.status ?? ""}`,
  );
  return (
    <div data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="app-panel app-panel__body case-detail-stack">
      {/* PHASE 12B CLUSTER 8 — case-level holds now come from the ONE
          canonical Legal-Hold authority (canonical CASE-scoped rows plus any
          legacy row not yet converted), and placing/releasing happens on the
          single Legal Holds surface. */}
      <p className="app-hint">
        <a href="/evidence-lifecycle/legal-holds" data-legal-holds-link>{expansionCopy.text("Manage legal holds")}</a>
      </p>
      <h3>{expansionCopy.text("Case-level holds")}</h3>
      {expansionCopy.text(filteredCaseHolds.length === 0 ? (
        <p className="app-hint">{expansionCopy.text("No case-level holds.")}</p>
      ) : (
        <ul className="case-detail-rows">
          {expansionCopy.text(filteredCaseHolds.map((h) => (
            <li key={h.id}>
              <strong>{h.title}</strong>
              <span>
                {expansionCopy.text(" · ")}
                {expansionCopy.text(identifierLabel(h.status))}
                {expansionCopy.text(" · placed ")}
                {expansionCopy.text(formatRelative(h.placedAtUtc))}
                {expansionCopy.text(h.releasedAtUtc
                  ? ` · released ${formatRelative(h.releasedAtUtc)}`
                  : "")}
              </span>
            </li>
          )))}
        </ul>
      ))}
      <h3>{expansionCopy.text("Evidence-level holds (")}{filteredEvidenceHolds.length}{expansionCopy.text(")")}</h3>
      {filteredEvidenceHolds.length === 0 ? (
        <p className="app-hint">{expansionCopy.text("No evidence-level holds inherited or applied.")}</p>
      ) : (
        <ul className="case-detail-rows">
          {filteredEvidenceHolds.slice(0, 25).map((h) => (
            <li key={h.id}>
              <code>{h.evidenceId}</code>
              <span>
                {expansionCopy.text(" · ")}
                {expansionCopy.text(identifierLabel(h.status))}
                {expansionCopy.text(" · ")}
                {expansionCopy.text(formatRelative(h.createdAt))}
              </span>
            </li>
          ))}
        </ul>
      )}
      {expansionCopy.text(typeof gov.auditReadinessScore === "number" ? (
        <p className="app-hint">{expansionCopy.text("Audit readiness score: ")}{gov.auditReadinessScore}{expansionCopy.text(" (")}{gov.blockerCount}{expansionCopy.text(" blockers).")}</p>
      ) : null)}
    </div>
  );
}

function DecisionsTab({
  envelope,
  filterText = "",
}: {
  envelope: MatterEnvelope;
  filterText?: string;
}) {
  const expansionCopy = useExpansionCopy();
  const wf = envelope.sections.workflows;
  const escalations = envelope.sections.reviewerCoordination.escalations;
  if (wf.items.length === 0 && escalations.length === 0) {
    // Phase IA-self-serve-completion — replaced identity-engineering
    // / feature-flag jargon with plain language. The underlying
    // behaviour (sensitive decisions may require an additional
    // confirmation step when configured) is unchanged; the copy just
    // describes it in words a lawyer / journalist can act on.
    return (
      <EmptyState
        title={expansionCopy.text("No review decisions yet")}
        body={expansionCopy.text("Decisions and escalations appear here once people act on linked evidence. Sensitive decisions (approval, rejection) may require an additional confirmation step when configured by your team.")}
      />
    );
  }
  const filteredWorkflows = matchesFilter(
    wf.items,
    filterText,
    (w) =>
      `${w.title ?? ""} ${w.workflowType ?? ""} ${w.status ?? ""} ${w.priority ?? ""}`,
  );
  const filteredEscalations = matchesFilter(
    escalations,
    filterText,
    (e) => `${e.evidenceId ?? ""} ${e.severity ?? ""} ${e.status ?? ""}`,
  );
  return (
    <div data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="app-panel app-panel__body case-detail-stack">
      <h3>{expansionCopy.text("Active workflows (")}{filteredWorkflows.length}{expansionCopy.text(")")}</h3>
      {expansionCopy.text(filteredWorkflows.length === 0 ? (
        <p className="app-hint">{expansionCopy.text("No active review workflows.")}</p>
      ) : (
        <ul className="case-detail-rows">
          {expansionCopy.text(filteredWorkflows.slice(0, 25).map((w) => (
            <li key={w.id}>
              <strong>{w.title}</strong>
              <span>
                {expansionCopy.text(" · ")}
                {expansionCopy.text(identifierLabel(w.workflowType))}
                {expansionCopy.text(" · ")}
                {expansionCopy.text(identifierLabel(w.status))}
                {expansionCopy.text(" · priority ")}
                {expansionCopy.text(identifierLabel(w.priority))}
                {expansionCopy.text(w.dueAtUtc ? ` · due ${formatRelative(w.dueAtUtc)}` : "")}
              </span>
            </li>
          )))}
        </ul>
      ))}
      <h3>{expansionCopy.text("Open escalations (")}{filteredEscalations.length}{expansionCopy.text(")")}</h3>
      {filteredEscalations.length === 0 ? (
        <p className="app-hint">{expansionCopy.text("No open escalations.")}</p>
      ) : (
        <ul className="case-detail-rows">
          {filteredEscalations.slice(0, 25).map((e) => (
            <li key={e.id} data-severity={e.severity}>
              <code>{e.evidenceId}</code>
              <span>
                {expansionCopy.text(" · ")}
                {expansionCopy.text(identifierLabel(e.severity))}
                {expansionCopy.text(" · ")}
                {expansionCopy.text(identifierLabel(e.status))}
                {expansionCopy.text(" · ")}
                {expansionCopy.text(formatRelative(e.createdAt))}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function RiskTab({ envelope }: { envelope: MatterEnvelope }) {
  const expansionCopy = useExpansionCopy();
  const r = envelope.risk;
  if (!r.data) {
    return (
      <EmptyState
        title={expansionCopy.text("Risk projection unavailable")}
        body={expansionCopy.text("The risk projection is a deterministic, explainable rollup of integrity, custody, review, escalation, SLA, governance, and export-readiness signals. It refreshes periodically; if it is unavailable here, retry shortly. The matter's evidence remains operational regardless of this projection.")}
      />
    );
  }
  return (
    <div data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="app-panel app-panel__body case-detail-stack">
      <p>
        <strong>{expansionCopy.text("Risk level:")}</strong> {expansionCopy.text(identifierLabel(r.data.riskLevel ?? "—"))}
        {expansionCopy.text(typeof r.data.riskScore === "number"
          ? ` (score ${r.data.riskScore})`
          : "")}
      </p>
      {expansionCopy.text(r.data.recommendedAction ? (
        <p className="app-hint">{expansionCopy.text("Recommended next operational action: ")}{r.data.recommendedAction}
        </p>
      ) : null)}
      {expansionCopy.text(r.data.reasonCodes && r.data.reasonCodes.length > 0 ? (
        <ul className="app-chip-row">
          {expansionCopy.text(r.data.reasonCodes.map((c) => (
            <li key={c}>
              <code>{c}</code>
            </li>
          )))}
        </ul>
      ) : (
        <p className="app-hint">{expansionCopy.text("No reason codes recorded.")}</p>
      ))}
      <p className="app-hint">{expansionCopy.text("Sampled ")}{expansionCopy.text(formatRelative(r.sampledAtUtc))}{expansionCopy.text(". This projection is operational decision support — it never asserts factual truth, authorship, or legal status.")}</p>
    </div>
  );
}

type MatterDiscussionThread = {
  id: string;
  evidenceId: string;
  kind: string;
  status: string;
  title: string;
  assignedToUserId: string | null;
  escalatedAtUtc: string | null;
  resolvedAtUtc: string | null;
  createdAt: string;
  updatedAt: string;
};

type MatterDiscussionEnvelope = {
  caseId: string;
  teamId: string | null;
  threads: ReadonlyArray<MatterDiscussionThread>;
  counts: {
    total: number;
    open: number;
    inProgress: number;
    resolved: number;
    closed: number;
    escalated: number;
  };
};

function CommunicationsTab({
  envelope,
  filterText = "",
}: {
  envelope: MatterEnvelope;
  filterText?: string;
}) {
  const expansionCopy = useExpansionCopy();
  const n = envelope.sections.notes;
  // PRO-K1-07 — the newest page plus any older pages the reader loaded.
  const caseNotes = useOlderCaseNotes(envelope.case.id, n);
  // Phase C2 — surface the Phase 16 discussion thread aggregator
  // alongside comments/annotations so reviewers see ALL matter-anchored
  // operational communication in one place.
  const [threads, setThreads] = useState<
    MatterDiscussionEnvelope | { error: string } | null
  >(null);
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const data = (await apiFetch(
          `/v1/cases/${encodeURIComponent(envelope.case.id)}/discussion-threads`,
        )) as MatterDiscussionEnvelope;
        if (alive) setThreads(data);
      } catch (err) {
        const e = err as { message?: string };
        if (alive)
          setThreads({ error: toSafeUserError(e, { message: "Could not load threads." }).message });
      }
    })();
    return () => {
      alive = false;
    };
  }, [envelope.case.id]);

  const discussionThreads =
    threads && !("error" in threads) ? threads.threads : [];
  const discussionCounts =
    threads && !("error" in threads) ? threads.counts : null;

  // Phase G3.2 — per-row filter wiring across all four communication
  // sub-sections.
  const filteredThreads = matchesFilter(
    discussionThreads,
    filterText,
    (t) => `${t.title ?? ""} ${t.kind ?? ""} ${t.status ?? ""}`,
  );
  const filteredCaseComments = matchesFilter(
    caseNotes.notes,
    filterText,
    (c) => `${c.body ?? ""} ${c.visibility ?? ""}`,
  );
  // PRO-K1-07 — the list is the newest page(s); the count is the case's own.
  const notesPage = caseNotes.page;
  const notesTruncation = caseNotesTruncationMessage(notesPage);
  const filteredReviewerComments = matchesFilter(
    n.unresolvedReviewerComments,
    filterText,
    (c) => `${c.evidenceId ?? ""}`,
  );

  if (
    n.caseComments.length === 0 &&
    n.unresolvedReviewerComments.length === 0 &&
    n.unresolvedAnnotations.length === 0 &&
    discussionThreads.length === 0
  ) {
    return (
      // Phase IA-cleanup — tab-level empty state. Discussion threads
      // are anchored to evidence (not directly to the case), so the
      // canonical way to start one is from any evidence's Discussion
      // tab. This copy is honest about that pattern instead of
      // implying case-level thread creation exists.
      <EmptyState
        title={expansionCopy.text("No discussion activity yet")}
        body={expansionCopy.text("Start a discussion from an evidence record in this case. Discussion threads, case-level comments, reviewer comments, and evidence annotations all surface here once they exist. Activity is workspace-scoped and audit-safe — it never appears on public verify pages.")}
      />
    );
  }
  return (
    <div data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="app-panel app-panel__body case-detail-stack">
      <h3>{expansionCopy.text("Discussion threads (")}{discussionThreads.length}
        {expansionCopy.text(discussionCounts ? ` · ${discussionCounts.escalated} escalated` : "")}{expansionCopy.text(")")}</h3>
      {threads && "error" in threads ? (
        <p className="app-hint">{threads.error}</p>
      ) : !threads ? (
        <p className="app-hint">{expansionCopy.text("Loading threads…")}</p>
      ) : discussionThreads.length === 0 ? (
        <p className="app-hint">{expansionCopy.text("No discussion threads on linked evidence yet. Reviewers can open a thread from any evidence's Discussion tab to coordinate operationally without leaving the matter context.")}</p>
      ) : (
        <ul data-matter-discussion-threads>
          {filteredThreads.slice(0, 25).map((t) => (
            <li
              key={t.id}
              data-matter-discussion-thread={t.id}
              data-thread-status={t.status}
              data-thread-escalated={t.escalatedAtUtc ? "true" : "false"}
            >
              <a
                href={`/evidence/${encodeURIComponent(
                  t.evidenceId,
                )}?tab=discussion&thread=${encodeURIComponent(t.id)}`}
              >
                <strong>{t.title}</strong>
              </a>
              <span>
                {expansionCopy.text(" · ")}
                {expansionCopy.text(identifierLabel(t.kind))}
                {expansionCopy.text(" · ")}
                {expansionCopy.text(identifierLabel(t.status))}
                {expansionCopy.text(t.escalatedAtUtc ? " · escalated" : "")}
                {expansionCopy.text(" · updated ")}
                {expansionCopy.text(formatRelative(t.updatedAt))}
              </span>
            </li>
          ))}
        </ul>
      )}

      <h3>{expansionCopy.text("Case-level comments (")}{expansionCopy.text(filterText.trim() ? filteredCaseComments.length : notesPage.total)}{expansionCopy.text(")")}</h3>
      {expansionCopy.text(notesTruncation ? (
        <p className="app-hint" data-matter-case-comments-truncated role="note">
          {notesTruncation}
          {expansionCopy.text(filterText.trim() ? ` ${CASE_NOTES_FILTER_SCOPE_MESSAGE}` : "")}
        </p>
      ) : null)}
      {filteredCaseComments.length === 0 ? (
        <p className="app-hint">{expansionCopy.text("No case-level comments.")}</p>
      ) : (
        <ul className="case-detail-rows">
          {expansionCopy.text(filteredCaseComments.map((c) => (
            <li key={c.id}>
              <em>{c.visibility}</em>
              <span>{expansionCopy.text(" · ")}{expansionCopy.text(formatRelative(c.createdAt))}</span>
              <p>{c.body}</p>
              {expansionCopy.text(c.resolvedAtUtc ? (
                <small>{expansionCopy.text("resolved ")}{expansionCopy.text(formatRelative(c.resolvedAtUtc))}</small>
              ) : null)}
            </li>
          )))}
        </ul>
      )}
      {notesPage.canLoadOlder ? (
        <p>
          <button
            type="button"
            className="app-button app-button--secondary"
            onClick={() => void caseNotes.loadOlder()}
            disabled={caseNotes.loading}
            data-matter-case-comments-load-older
          >
            {caseNotes.loading ? ownedPresentationText("Loading older notes…", expansionCopy.locale) : expansionCopy.text(LOAD_OLDER_NOTES_LABEL)}
          </button>
        </p>
      ) : null}
      {expansionCopy.text(caseNotes.error ? (
        <p className="app-hint" role="alert" data-matter-case-comments-load-older-error>
          {caseNotes.error}
        </p>
      ) : null)}
      <h3>{expansionCopy.text("Unresolved reviewer comments (")}{filteredReviewerComments.length}{expansionCopy.text(")")}</h3>
      {filteredReviewerComments.length === 0 ? (
        <p className="app-hint">{expansionCopy.text("No unresolved reviewer comments.")}</p>
      ) : (
        <ul className="case-detail-rows">
          {filteredReviewerComments.slice(0, 25).map((c) => (
            <li key={c.id}>
              <code>{c.evidenceId}</code>
              <span>{expansionCopy.text(" · ")}{expansionCopy.text(formatRelative(c.createdAt))}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * T-113 — the ONE case-assignment surface (CaseAssignment rows, POST/DELETE
 * /v1/cases/:id/assignments). The Enterprise Matter Workspace renders it as
 * its Assignments tab; the simple case view (Team on a Personal Workspace)
 * renders the SAME component where reviewer operations are included. It reads
 * only the envelope fields both case views receive from
 * GET /v1/cases/:id/matter-workspace.
 */
export type CaseAssignmentsEnvelope = {
  case: { teamId: string | null };
  viewer: {
    canAssign?: boolean;
    disabledReasons?: Readonly<Partial<Record<string, string>>>;
  };
  assignments: MatterEnvelope["assignments"];
};

export function AssignmentsTab({
  envelope,
  filterText = "",
  caseId,
  onChanged,
}: {
  envelope: CaseAssignmentsEnvelope;
  filterText?: string;
  // Phase 6 (SCOPE B) — the interactive assign/unassign controls need
  // the case id (for the write endpoints) and a refetch callback so the
  // list refreshes after a mutation without a full page reload.
  caseId: string;
  onChanged: () => void;
}) {
  const expansionCopy = useExpansionCopy();
  const assignments = envelope.assignments;
  // Phase 6 (SCOPE B) — the backend already emits `viewer.canAssign`
  // from the SAME canonical guard the write routes enforce
  // (evaluateCaseMutationPermission("ASSIGN")). We render the manage
  // controls only when the mutation would actually be accepted, and
  // never on a case without a workspace (the assignment service rejects it).
  //
  // D37 — this used to test the case scope for "TEAM", but the
  // envelope's scope vocabulary is SHARED / SINGLE_OCCUPANT, so the control
  // was disabled for everyone. And the server keys disabled reasons by
  // camel-cased action name ("assign"), not "ASSIGN", so the reason was
  // never found.
  const hasWorkspace = envelope.case.teamId !== null;
  const canAssign = envelope.viewer.canAssign === true && hasWorkspace;
  const assignDisabledReason = !hasWorkspace
    ? "Cases outside a team workspace do not support assignments."
    : envelope.viewer.disabledReasons?.["assign"] ??
      "You need a manage-level role to change assignments.";

  const [pickerOpen, setPickerOpen] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);

  // Mirror the review-operations assign shape: a single audited POST to
  // the canonical /assignments endpoint. Returns `{ ok }` so the modal
  // stays open on failure for a retry. Errors are surfaced through the
  // sanctioned toSafeUserError path only.
  const submitAssignment = useCallback(
    async (input: {
      userId: string;
      role: AssignmentRole;
      note: string | null;
    }): Promise<{ ok: boolean }> => {
      setBanner(null);
      try {
        await apiFetch(`/v1/cases/${encodeURIComponent(caseId)}/assignments`, {
          method: "POST",
          body: JSON.stringify({
            assignedToUserId: input.userId,
            role: input.role,
            note: input.note,
          }),
        });
        onChanged();
        return { ok: true };
      } catch (err) {
        const e = err as { message?: string };
        setBanner(
          toSafeUserError(e, {
            message: "Unable to add the assignment.",
          }).message,
        );
        return { ok: false };
      }
    },
    [caseId, onChanged],
  );

  // Unassign = canonical DELETE (soft REMOVE + audit) on the existing
  // assignment row. Never mutates case ownership, custody, or evidence.
  const unassign = useCallback(
    async (assignmentId: string) => {
      setBanner(null);
      setRemovingId(assignmentId);
      try {
        await apiFetch(
          `/v1/cases/${encodeURIComponent(caseId)}/assignments/${encodeURIComponent(assignmentId)}`,
          { method: "DELETE" },
        );
        onChanged();
      } catch (err) {
        const e = err as { message?: string };
        setBanner(
          toSafeUserError(e, {
            message: "Unable to remove the assignment.",
          }).message,
        );
      } finally {
        setRemovingId(null);
      }
    },
    [caseId, onChanged],
  );

  const active = matchesFilter(
    assignments.filter((a) => a.status === "ACTIVE"),
    filterText,
    (a) =>
      `${a.role ?? ""} ${a.assignedToUserId ?? ""} ${a.note ?? ""} ${a.status ?? ""}`,
  );
  const removed = matchesFilter(
    assignments.filter((a) => a.status !== "ACTIVE"),
    filterText,
    (a) => `${a.role ?? ""} ${a.assignedToUserId ?? ""} ${a.status ?? ""}`,
  );

  const assignButton = canAssign ? (
    <Button
      variant="primary"
      size="sm"
      data-matter-assignments-add
      onClick={() => setPickerOpen(true)}
    >{expansionCopy.text("Assign teammate")}</Button>
  ) : (
    <div>
      <ReasonedActionButton
        className="app-secondary-action"
        data-matter-assignments-add
        data-disabled="true"
        disabled
        disabledReason={assignDisabledReason}
      >{expansionCopy.text("Assign teammate")}</ReasonedActionButton>
    </div>
  );

  return (
    <div data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="app-panel app-panel__body case-detail-stack">
      <div className="app-panel__head-row">
        <h3>{expansionCopy.text("Active assignments (")}{active.length}{expansionCopy.text(")")}</h3>
        {assignButton}
      </div>

      {expansionCopy.text(banner ? (
        <div
          className="app-alert app-alert--warn"
          role="alert"
          data-matter-assignments-error
        >
          {banner}
        </div>
      ) : null)}

      {expansionCopy.text(active.length === 0 ? (
        <EmptyState
          title={expansionCopy.text("No assignments yet")}
          body={
            expansionCopy.text(canAssign
              ? "Assign a teammate to this case using the button above. The assignment history shows here once someone is assigned."
              : "No one is assigned to this case yet. A workspace Owner or Admin (or the case OWNER) can assign teammates.")
          }
        />
      ) : (
        <ul className="case-detail-rows">
          {expansionCopy.text(active.map((a) => (
            <li
              key={a.id}
              className="app-inner-surface case-detail-row"
              data-matter-assignment-row={a.id}
            >
              <strong>{expansionCopy.text(identifierLabel(a.role))}</strong>
              <span>{expansionCopy.text(" · ")}{a.assignedToUserId}</span>
              <small>{expansionCopy.text(" · assigned ")}{expansionCopy.text(formatRelative(a.assignedAtUtc))}</small>
              {expansionCopy.text(a.note ? <p>{a.note}</p> : null)}
              {expansionCopy.text(canAssign ? (
                <Button
                  variant="secondary"
                  size="sm"
                  data-matter-assignment-unassign={a.id}
                  disabled={removingId === a.id}
                  onClick={() => void unassign(a.id)}
                >
                  {expansionCopy.text(removingId === a.id ? "Removing…" : "Unassign")}
                </Button>
              ) : null)}
            </li>
          )))}
        </ul>
      ))}

      {expansionCopy.text(removed.length > 0 ? (
        <>
          <h3>{expansionCopy.text("History (")}{removed.length}{expansionCopy.text(")")}</h3>
          <ul className="case-detail-rows">
            {expansionCopy.text(removed.slice(0, 25).map((a) => (
              <li key={a.id}>
                <span>{expansionCopy.text(identifierLabel(a.role))}</span>
                <span>{expansionCopy.text(" · ")}{a.assignedToUserId}</span>
                {expansionCopy.text(a.removedAtUtc ? (
                  <small>{expansionCopy.text(" · removed ")}{expansionCopy.text(formatRelative(a.removedAtUtc))}</small>
                ) : null)}
              </li>
            )))}
          </ul>
        </>
      ) : null)}

      <AssignmentPickerModal
        open={pickerOpen}
        caseId={caseId}
        onClose={() => setPickerOpen(false)}
        onSubmit={submitAssignment}
      />
    </div>
  );
}

function AuditTab({
  envelope,
  filterText = "",
}: {
  envelope: MatterEnvelope;
  filterText?: string;
}) {
  const expansionCopy = useExpansionCopy();
  const ci = envelope.sections.custodyAndIntegrity;
  const filteredSnapshots = matchesFilter(
    ci.integritySnapshots,
    filterText,
    (s) =>
      `${s.evidenceId ?? ""} ${s.overallStatus ?? ""} ${(s.reasonCodes ?? []).join(" ")}`,
  );
  const filteredLifecycle = matchesFilter(
    ci.lifecycleStateCounts,
    filterText,
    (c) => `${c.lifecycleState ?? ""}`,
  );
  const filteredVerification = matchesFilter(
    ci.verificationStatusCounts,
    filterText,
    (c) => `${c.verificationStatus ?? ""}`,
  );
  if (
    ci.integritySnapshots.length === 0 &&
    ci.custodyEventTotals.eventsLast30d === 0
  ) {
    return (
      <EmptyState
        title={expansionCopy.text("No audit activity in the last 30 days")}
        body={expansionCopy.text("Audit visibility consolidates custody events, integrity snapshots, and lifecycle counts. Quiet here means no recorded changes — not that the matter is inactive. Recent activity from the broader workspace appears in the Timeline tab.")}
      />
    );
  }
  return (
    <div data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="app-panel app-panel__body case-detail-stack">
      <Grid>
        <Tile
          label={expansionCopy.text("Custody events (30d)")}
          value={ci.custodyEventTotals.eventsLast30d}
        />
      </Grid>
      <h3>{expansionCopy.text("Lifecycle states")}</h3>
      {expansionCopy.text(filteredLifecycle.length === 0 ? (
        <p className="app-hint">{expansionCopy.text("No lifecycle state breakdown available.")}</p>
      ) : (
        <ul className="app-chip-row">
          {expansionCopy.text(filteredLifecycle.map((c) => (
            <li key={c.lifecycleState}>
              <span>{expansionCopy.text(identifierLabel(c.lifecycleState))}</span>
              <span>{expansionCopy.text(" · ")}{c.count}</span>
            </li>
          )))}
        </ul>
      ))}
      <h3>{expansionCopy.text("Verification statuses")}</h3>
      {expansionCopy.text(filteredVerification.length === 0 ? (
        <p className="app-hint">{expansionCopy.text("No verification status breakdown available.")}</p>
      ) : (
        <ul className="app-chip-row">
          {expansionCopy.text(filteredVerification.map((c) => (
            <li key={c.verificationStatus}>
              <span>{expansionCopy.text(identifierLabel(c.verificationStatus))}</span>
              <span>{expansionCopy.text(" · ")}{c.count}</span>
            </li>
          )))}
        </ul>
      ))}
      <h3>{expansionCopy.text("Integrity snapshots (")}{filteredSnapshots.length}{expansionCopy.text(")")}</h3>
      {filteredSnapshots.length === 0 ? (
        <p className="app-hint">{expansionCopy.text("No integrity snapshots recorded.")}</p>
      ) : (
        <ul className="case-detail-rows">
          {filteredSnapshots.slice(0, 25).map((s) => (
            <li key={s.evidenceId} data-status={s.overallStatus}>
              <code>{s.evidenceId}</code>
              <span>{expansionCopy.text(" · ")}{s.overallStatus}</span>
              {expansionCopy.text(s.reasonCodes.length > 0 ? (
                <small>{expansionCopy.text(" · ")}{expansionCopy.text(s.reasonCodes.join(", "))}</small>
              ) : null)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ExportTab({
  envelope,
  filterText = "",
}: {
  envelope: MatterEnvelope;
  filterText?: string;
}) {
  const expansionCopy = useExpansionCopy();
  const d = envelope.sections.deliverables;
  const filteredReports = matchesFilter(
    d.reports,
    filterText,
    (r) => `${r.evidenceId ?? ""} ${r.version ?? ""}`,
  );
  const filteredPackages = matchesFilter(
    d.packages,
    filterText,
    (p) => `${p.evidenceId ?? ""} ${p.version ?? ""}`,
  );
  const filteredLinks = matchesFilter(
    d.externalReviewLinks,
    filterText,
    (l) => `${l.evidenceId ?? ""} ${l.viewerType ?? ""}`,
  );
  if (
    d.reports.length === 0 &&
    d.packages.length === 0 &&
    d.externalReviewLinks.length === 0
  ) {
    return (
      <EmptyState
        title={expansionCopy.text("No deliverables ready")}
        body={expansionCopy.text("Report PDFs and Verification Package ZIPs are generated per-evidence after finalization. When ready, they appear here with their version + generation time. The Report PDF and the Verification Package ZIP are separate artifacts — neither is a substitute for the other.")}
      />
    );
  }
  return (
    <div data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="app-panel app-panel__body case-detail-stack">
      <Grid>
        <Tile label={expansionCopy.text("Report PDFs ready")} value={d.counts.reportsReady} />
        <Tile
          label={expansionCopy.text("Verification Package ZIPs ready")}
          value={d.counts.packagesReady}
        />
        <Tile label={expansionCopy.text("Pending deliverables")} value={d.counts.deliverablesPending} />
      </Grid>
      <h3>{expansionCopy.text("Report PDFs (")}{filteredReports.length}{expansionCopy.text(")")}</h3>
      {filteredReports.length === 0 ? (
        <p className="app-hint">{expansionCopy.text("No Report PDFs generated.")}</p>
      ) : (
        <ul className="case-detail-rows">
          {filteredReports.slice(0, 25).map((r) => (
            <li key={r.id}>
              <code>{r.evidenceId}</code>
              <span>
                {expansionCopy.text(" · v")}
                {r.version}
                {expansionCopy.text(r.generatedAtUtc
                  ? ` · ${formatRelative(r.generatedAtUtc)}`
                  : "")}
              </span>
            </li>
          ))}
        </ul>
      )}
      <h3>{expansionCopy.text("Verification Package ZIPs (")}{filteredPackages.length}{expansionCopy.text(")")}</h3>
      {filteredPackages.length === 0 ? (
        <p className="app-hint">{expansionCopy.text("No Verification Package ZIPs generated.")}</p>
      ) : (
        <ul className="case-detail-rows">
          {filteredPackages.slice(0, 25).map((p) => (
            <li key={p.id}>
              <code>{p.evidenceId}</code>
              <span>
                {expansionCopy.text(" · v")}
                {p.version}
                {expansionCopy.text(p.generatedAtUtc
                  ? ` · ${formatRelative(p.generatedAtUtc)}`
                  : "")}
              </span>
            </li>
          ))}
        </ul>
      )}
      <h3>{expansionCopy.text("External review links (")}{filteredLinks.length}{expansionCopy.text(")")}</h3>
      {filteredLinks.length === 0 ? (
        <p className="app-hint">{expansionCopy.text("No external review links.")}</p>
      ) : (
        <ul className="case-detail-rows">
          {filteredLinks.slice(0, 25).map((l) => (
            <li key={l.id}>
              <code>{l.evidenceId}</code>
              <span>{expansionCopy.text(" · ")}{l.viewerType}</span>
              <small>{expansionCopy.text(" · ")}{expansionCopy.text(formatRelative(l.createdAt))}</small>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// =============================================================================
// Helpers
// =============================================================================

function Tile({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone?: "neutral" | "warning";
}) {
  const expansionCopy = useExpansionCopy();
  // CANONICAL KPI CARD — the same `.app-kpi-card` the Personal Overview and
  // the operational dashboards render. `tone` is SEMANTIC (a warning count is
  // a warning on every surface), never a workspace-kind variant.
  return (
    <div data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="app-kpi-card" data-tone={tone === "warning" ? "amber" : "slate"}>
      <span className="app-kpi-card__label">{expansionCopy.text(label)}</span>
      <span className="app-kpi-card__value">{value}</span>
    </div>
  );
}

function Grid({ children }: { children: React.ReactNode }) {
  return (
    <div className="app-grid-kpis app-grid-kpis--dense" data-matter-grid>
      {children}
    </div>
  );
}

function EmptyState({ title, body }: { title: string; body: string }) {
  const expansionCopy = useExpansionCopy();
  // Phase 7B — visual shell now delegates to the shared design-system
  // EmptyState (framed, token-driven). Copy + honesty discipline is
  // unchanged; `body` maps to the shared `purpose` slot.
  return (
    <div data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} data-matter-empty role="status">
      <UiEmptyState title={title} purpose={body} framed compact />
    </div>
  );
}

function formatRelative(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toISOString().replace("T", " ").slice(0, 16) + " UTC";
  } catch {
    return iso;
  }
}
