"use client";
import { useEvidenceCopy as useExpansionCopy } from "../../../lib/evidence-copy/use-evidence-copy";
import { toSafeUserError } from "../../../lib/feedback/toSafeUserError";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { EVIDENCE_LIBRARY_RECORD_FIGURE_COPY, buildEvidenceBulkRequest } from "@proovra/shared";
import { X } from "lucide-react";
import { PageShell, useToast } from "../../../components/ui";
import { apiFetch } from "../../../lib/api";
import { listAllCases } from "../../../lib/cases/listAllCases";
import { PageRouteGate } from "../../../components/navigation/PageRouteGate";
import {
  useActiveSpaceId,
  usePlanFeatureGate,
  usePlatformContext,
} from "../../../lib/platform-context";
import { captureException } from "../../../lib/sentry";
import { startPackageDownload } from "../../../lib/evidence/package-download";
import { describeReportDownloadFailure } from "../../../lib/evidence/report-download-feedback";
import { ARTIFACT_WINDOW_BLOCKED_MESSAGE, openPendingArtifactWindow } from "../../../lib/evidence/artifact-window";
import { EvidenceLibraryHeader } from "./components/EvidenceLibraryHeader";
import { EvidenceMetrics } from "./components/EvidenceMetrics";
import {
  EvidenceFilters,
  type EvidenceFilterState,
} from "./components/EvidenceFilters";
import { EvidenceList } from "./components/EvidenceList";
import { QueueSelectionPreview } from "./components/QueueSelectionPreview";
import { useInspectorHost } from "./lib/useInspectorHost";
import { SavedViewsMenu } from "./components/SavedViewsMenu";
import { mayShareSavedViewsIn } from "../../../lib/evidence/saved-view-sharing";
import { BulkActionsToolbar } from "./components/BulkActionsToolbar";
import "./evidence-library.css";
import type {
  EvidenceBulkAction,
  EvidenceBulkActionResponse,
  CasesListResponse,
  DetailWorkspaceState,
  EvidenceLibrarySummaryResponse,
  EvidenceListQuery,
  EvidenceListResponse,
  EvidenceResponse,
  EvidenceSavedView,
  EvidenceSavedViewsResponse,
  LibraryLoadState,
  ArtifactStatusResponse,
  ReportResponse,
  VerificationPackageResponse,
  WorkspaceCapabilitySnapshot,
} from "./lib/evidence-library-types";
import { storageProtectionClassOf } from "./lib/evidence-library-types";
import {
  getCaseName,
} from "./lib/evidence-library-helpers";
import { buildReviewPriority } from "./lib/evidence-library-alerts";
import { trustFilterChips, type TrustChipKey } from "./lib/evidence-trust-filter-chips";
import { evidenceVerificationPageHref } from "../../../lib/verification-links-href";

const SERVER_PAGE_LIMIT = 50;

const DEFAULT_FILTERS: EvidenceFilterState = {
  search: "",
  scope: "active",
  status: "all",
  type: "all",
  review: "all",
  exportReadiness: "all",
  caseAssignment: "all",
  retention: "all",
  sort: "newest",
  tsaStatus: "all",
  otsStatus: "all",
  verificationDisclosure: "all",
  verificationStatus: "all",
  acquisition: "all",
};

/**
 * Phase EVIDENCE-LIBRARY-DATA-ACCURACY — summary endpoint URL.
 *
 * The summary accepts the same filter parameters as the list
 * endpoint (it reuses `parseEvidenceListQuery` +
 * `buildEvidenceListBaseWhere` server-side), so the workspace
 * counts stay in lock-step with whatever filters the user has
 * applied. Pagination params (limit / cursor) are deliberately
 * omitted — the summary is an aggregation, not a page.
 */
function buildEvidenceLibrarySummaryPath(query: EvidenceListQuery) {
  const params = new URLSearchParams();
  params.set("scope", query.scope);
  if (query.search) params.set("search", query.search);
  if (query.status && query.status !== "all") params.set("status", query.status);
  if (query.type && query.type !== "all") params.set("type", query.type);
  if (query.caseAssignment && query.caseAssignment !== "all") {
    params.set("caseAssignment", query.caseAssignment);
  }
  if (query.caseId) params.set("caseId", query.caseId);
  if (query.reportReady && query.reportReady !== "all") {
    params.set("reportReady", query.reportReady);
  }
  if (query.tsaStatus && query.tsaStatus !== "all") {
    params.set("tsaStatus", query.tsaStatus);
  }
  if (query.otsStatus && query.otsStatus !== "all") {
    params.set("otsStatus", query.otsStatus);
  }
  if (query.verificationDisclosure && query.verificationDisclosure !== "all") {
    params.set("verificationDisclosure", query.verificationDisclosure);
  }
  if (query.verificationStatus && query.verificationStatus !== "all") {
    params.set("verificationStatus", query.verificationStatus);
  }
  if (query.acquisition && query.acquisition !== "all") {
    params.set("acquisition", query.acquisition);
  }
  if (query.review && query.review !== "all") params.set("review", query.review);
  if (query.retention && query.retention !== "all") params.set("retention", query.retention);
  return `/v1/evidence/library-summary?${params.toString()}`;
}

function buildEvidenceListPath(query: EvidenceListQuery) {
  const params = new URLSearchParams();
  params.set("scope", query.scope);
  params.set("limit", String(query.limit));

  if (query.cursor) params.set("cursor", query.cursor);
  if (query.search) params.set("search", query.search);
  if (query.status && query.status !== "all") params.set("status", query.status);
  if (query.type && query.type !== "all") params.set("type", query.type);
  if (query.caseAssignment && query.caseAssignment !== "all") {
    params.set("caseAssignment", query.caseAssignment);
  }
  if (query.caseId) params.set("caseId", query.caseId);
  if (query.reportReady && query.reportReady !== "all") {
    params.set("reportReady", query.reportReady);
  }
  if (query.tsaStatus && query.tsaStatus !== "all") {
    params.set("tsaStatus", query.tsaStatus);
  }
  if (query.otsStatus && query.otsStatus !== "all") {
    params.set("otsStatus", query.otsStatus);
  }
  if (query.verificationDisclosure && query.verificationDisclosure !== "all") {
    params.set("verificationDisclosure", query.verificationDisclosure);
  }
  if (query.verificationStatus && query.verificationStatus !== "all") {
    params.set("verificationStatus", query.verificationStatus);
  }
  if (query.acquisition && query.acquisition !== "all") {
    params.set("acquisition", query.acquisition);
  }
  if (query.review && query.review !== "all") params.set("review", query.review);
  if (query.retention && query.retention !== "all") params.set("retention", query.retention);
  if (query.sort) params.set("sort", query.sort);

  return `/v1/evidence?${params.toString()}`;
}

/**
 * Phase HOME-PROOF — visible chip strip for trust-signal filters.
 *
 * When Home priority links land here they apply a backend filter that
 * isn't reflected in the existing dropdown UI. The chip strip makes
 * the active filter visible (so the user understands *why* the list
 * is reduced) and dismissable in one click.
 */
function ActiveTrustFilterChips({
  filters,
  onClear,
}: {
  filters: EvidenceFilterState;
  onClear: (key: TrustChipKey) => void;
}) {
  const expansionCopy = useExpansionCopy();
  const chips = trustFilterChips(filters);
  if (chips.length === 0) return null;
  return (
    // Part 3 — this strip used to describe itself with inline style objects
    // carrying a private hex palette. It now uses the canonical `.app-chip`,
    // so the route declares no colour values of its own here.
    <div data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="app-chip-row evidence-library-active-chips" data-evidence-active-filter-chips>
      {expansionCopy.text(chips.map((c) => (
        <span key={c.key} className="app-chip" data-evidence-filter-chip={c.key}>
          {c.label}
          <button
            type="button"
            className="evidence-library-active-chips__clear"
            onClick={() => onClear(c.key)}
            aria-label={expansionCopy.text(`Clear ${c.label}`)}
          >
            <X size={13} strokeWidth={2.2} aria-hidden="true" />
          </button>
        </span>
      )))}
    </div>
  );
}

/**
 * Phase HOME-PROOF — read trust-signal filters from URL on first load.
 * Lets Home priority deep-links land on a pre-filtered Evidence view
 * (e.g. `/evidence?tsaStatus=FAILED`). We deliberately read the URL
 * directly (not useSearchParams) to avoid Suspense boundaries here.
 */
function readUrlFilterOverrides(): Partial<EvidenceFilterState> {
  if (typeof window === "undefined") return {};
  const params = new URLSearchParams(window.location.search);
  const out: Partial<EvidenceFilterState> = {};
  const tsa = params.get("tsaStatus");
  if (tsa) out.tsaStatus = tsa.toUpperCase();
  const ots = params.get("otsStatus");
  if (ots) out.otsStatus = ots.toUpperCase();
  const disclosure = params.get("verificationDisclosure");
  if (disclosure) out.verificationDisclosure = disclosure.toUpperCase();
  const vs = params.get("verificationStatus");
  if (vs) out.verificationStatus = vs.toUpperCase();
  const acq = params.get("acquisition");
  if (acq) out.acquisition = acq.toUpperCase();
  const status = params.get("status");
  if (status) out.status = status.toLowerCase();
  const type = params.get("type");
  if (type) out.type = type.toLowerCase();
  return out;
}

// Phase 38.9 — wrap in canonical PageRouteGate. The inner component
// retains its existing capability behavior; the gate short-circuits
// denied states with the canonical structured panel.
/** Inside the roughly ten minutes a preview URL in a loaded detail lasts. */
const DETAIL_CACHE_TTL_MS = 5 * 60 * 1000;

export default function EvidenceLibraryPage() {
  return (
    <PageRouteGate routeId="workspace.evidence">
      <EvidenceLibraryPageInner />
    </PageRouteGate>
  );
}

function EvidenceLibraryPageInner() {
  const expansionCopy = useExpansionCopy();
  const router = useRouter();
  const { addToast } = useToast();
  // The canonical workspace/context envelope — identity, not commerce.
  const { envelope, contextGeneration } = usePlatformContext();
  const activeSpaceId = useActiveSpaceId();
  const detailCacheRef = useRef<Record<string, { detail: DetailWorkspaceState; loadedAtMs: number }>>({});
  const evidenceRequestRef = useRef(0);
  /** Part 3 — monotonic id so only the NEWEST detail request may write state. */
  const detailRequestRef = useRef(0);

  const [filters, setFilters] = useState<EvidenceFilterState>(DEFAULT_FILTERS);
  const [debouncedSearch, setDebouncedSearch] = useState(DEFAULT_FILTERS.search);
  const [library, setLibrary] = useState<LibraryLoadState>({
    cases: [],
    savedViews: [],
    items: [],
    pageInfo: null,
  });
  const [supportLoaded, setSupportLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [currentCursor, setCurrentCursor] = useState<string | null>(null);
  const [cursorHistory, setCursorHistory] = useState<Array<string | null>>([]);
  const [pageNumber, setPageNumber] = useState(1);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<DetailWorkspaceState | null>(null);
  /**
   * Part 3 — WHICH record the loaded `selectedDetail` actually belongs to.
   *
   * Without this the Inspector rendered the PREVIOUS record's metadata for
   * the whole time a newly selected record was in flight (and permanently,
   * on a cache hit that lost a race). The Inspector now only ever receives
   * a detail whose id matches the active record.
   */
  const [detailForId, setDetailForId] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  /**
   * Part 3 — Inspector visibility. Deliberately INDEPENDENT of both
   * `selectedId` (the single record the Inspector describes) and
   * `selectedIds` (the checkbox/bulk selection). Closing the Inspector
   * destroys neither. A compact viewport hosts it in the canonical dialog
   * and never opens that dialog by itself: see `useInspectorHost`.
   */
  const { inspectorOpen, compactInspector, openInspector, dismissInspector } = useInspectorHost();
  /**
   * Phase EVIDENCE-LIBRARY-DATA-ACCURACY — workspace summary.
   *
   * Null when the new `/v1/evidence/library-summary` endpoint is
   * unreachable. The metric cards then label every non-trivial
   * card "On this page" and the package-readiness card specifically
   * says "Package readiness unavailable" — we NEVER fall back to the
   * `latestReportVersion` proxy for package state.
   */
  const [workspaceSummary, setWorkspaceSummary] =
    useState<EvidenceLibrarySummaryResponse | null>(null);
  const defaultSavedViewAppliedRef = useRef(false);
  const urlFiltersAppliedRef = useRef(false);

  // Phase HOME-PROOF — apply URL trust-signal filters once on mount so
  // Home priority deep-links (e.g. /evidence?tsaStatus=FAILED) land on
  // a pre-filtered view. Subsequent edits to filters go through the
  // normal updateFilters path.
  useEffect(() => {
    if (urlFiltersAppliedRef.current) return;
    urlFiltersAppliedRef.current = true;
    const overrides = readUrlFilterOverrides();
    if (Object.keys(overrides).length > 0) {
      setFilters((prev) => ({ ...prev, ...overrides }));
    }
  }, []);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setDebouncedSearch(filters.search);
    }, 300);

    return () => window.clearTimeout(timeout);
  }, [filters.search]);

  const caseMap = useMemo(
    () => new Map(library.cases.map((item) => [item.id, item.name] as const)),
    [library.cases]
  );

  const serverQuery = useMemo<EvidenceListQuery>(
    () => ({
      scope: filters.scope,
      limit: SERVER_PAGE_LIMIT,
      cursor: currentCursor,
      search: debouncedSearch.trim() || undefined,
      status: filters.status !== "all" ? filters.status : undefined,
      type: filters.type !== "all" ? filters.type : undefined,
      caseAssignment:
        filters.caseAssignment === "assigned" || filters.caseAssignment === "unassigned"
          ? filters.caseAssignment
          : "all",
      reportReady:
        filters.exportReadiness === "report-available"
          ? "ready"
          : filters.exportReadiness === "report-missing"
            ? "missing"
            : "all",
      tsaStatus: filters.tsaStatus !== "all" ? filters.tsaStatus : undefined,
      otsStatus: filters.otsStatus !== "all" ? filters.otsStatus : undefined,
      verificationDisclosure:
        filters.verificationDisclosure !== "all" ? filters.verificationDisclosure : undefined,
      verificationStatus:
        filters.verificationStatus !== "all" ? filters.verificationStatus : undefined,
      acquisition: filters.acquisition !== "all" ? filters.acquisition : undefined,
      review: filters.review !== "all" ? filters.review : undefined,
      retention: filters.retention !== "all" ? filters.retention : undefined,
      sort:
        filters.sort === "oldest" || filters.sort === "priority"
          ? filters.sort
          : "newest",
    }),
    [
      currentCursor,
      debouncedSearch,
      filters.caseAssignment,
      filters.exportReadiness,
      filters.scope,
      filters.sort,
      filters.status,
      filters.type,
      filters.tsaStatus,
      filters.otsStatus,
      filters.verificationDisclosure,
      filters.verificationStatus,
      filters.acquisition,
      filters.review,
      filters.retention,
    ]
  );

  const updateFilters = useCallback((next: EvidenceFilterState) => {
    setFilters(next);
    setCurrentCursor(null);
    setCursorHistory([]);
    setPageNumber(1);
    setSelectedIds(new Set());
  }, []);

  const loadSupportData = useCallback(
    async (force = false) => {
      if (!force && supportLoaded) {
        return;
      }

      // COMMERCIAL AUTHORITY (2026-09-03) — `/v1/billing/overview` was dropped.
      //
      // The library fetched the caller's ENTIRE billing aggregate — every
      // workspace, its plan, storage and seats — on every load, to answer one
      // question: is a PDF report included here. That is an entitlement the
      // server already owns and already enforces
      // (`billing-enforcement.service.ts` refuses with 409
      // REPORT_NOT_INCLUDED), so deriving it again in the browser was a second
      // opinion about a decision the browser does not get to make.
      const [casesRes, savedViewsRes] = await Promise.allSettled([
        // F-21 — every page: the list stopped at the newest 200 cases.
        listAllCases((cursorParam) =>
          apiFetch(`/v1/cases?limit=200${cursorParam ? `&${cursorParam}` : ""}`),
        ) as Promise<CasesListResponse>,
        apiFetch("/v1/evidence/saved-views") as Promise<EvidenceSavedViewsResponse>,
      ]);

      setLibrary((current) => ({
        ...current,
        cases:
          casesRes.status === "fulfilled" && Array.isArray(casesRes.value.items)
            ? casesRes.value.items
            : current.cases,
        savedViews:
          savedViewsRes.status === "fulfilled" && Array.isArray(savedViewsRes.value.items)
            ? savedViewsRes.value.items
            : current.savedViews,
      }));
      setSupportLoaded(true);
    },
    [supportLoaded]
  );

  const loadLibraryPage = useCallback(
    async (query: EvidenceListQuery) => {
      const requestId = evidenceRequestRef.current + 1;
      evidenceRequestRef.current = requestId;
      setError(null);

      try {
        // Phase EVIDENCE-LIBRARY-DATA-ACCURACY — list + summary in
        // parallel. List failure remains a hard fail (existing
        // behaviour). Summary failure is soft: we null the state
        // and the metric cards transparently surface the fallback
        // labels — package readiness specifically becomes
        // "Package readiness unavailable" (no silent
        // latestReportVersion proxy).
        const [evidence, summarySettled] = await Promise.all([
          apiFetch(buildEvidenceListPath(query)) as Promise<EvidenceListResponse>,
          (async () => {
            try {
              return (await apiFetch(
                buildEvidenceLibrarySummaryPath(query),
              )) as EvidenceLibrarySummaryResponse;
            } catch {
              return null;
            }
          })(),
        ]);

        if (evidenceRequestRef.current !== requestId) {
          return;
        }

        setLibrary((current) => ({
          ...current,
          items: Array.isArray(evidence.items) ? evidence.items : [],
          pageInfo: evidence.pageInfo ?? null,
          totalCount: typeof evidence.totalCount === "number" ? evidence.totalCount : undefined,
        }));
        setWorkspaceSummary(summarySettled);
      } catch (loadError) {
        if (evidenceRequestRef.current !== requestId) {
          return;
        }

        const message =
          toSafeUserError(loadError, { message: "Failed to load evidence library" }).message;
        setError(message);
        setLibrary((current) => ({
          ...current,
          items: [],
          pageInfo: null,
        }));
        // Phase EVIDENCE-LIBRARY-DATA-ACCURACY — clear the summary
        // too so the metric cards switch to the honest fallback
        // labels instead of showing stale workspace numbers.
        setWorkspaceSummary(null);
        captureException(loadError, {
          feature: "web_evidence_library_scope_load",
          query,
        });
        addToast(message, "error");
      }
    },
    [addToast]
  );

  const loadDetail = useCallback(
    async (evidenceId: string, force = false) => {
      const selectedListItem = library.items.find((item) => item.id === evidenceId);
      if (!selectedListItem) return;

      // Part 3 — STALE-RESPONSE GUARD. `loadLibraryPage` already had one;
      // this loader did not, so a slow request for record A could resolve
      // after a fast request for record B and overwrite the Inspector with
      // A's report, package, capabilities and case name.
      const requestId = ++detailRequestRef.current;

      setDetailError(null);

      // A preview URL in this detail lasts about ten minutes, so a cached detail
      // is reused only well inside that, or the preview fails until a refresh.
      const cached = detailCacheRef.current[evidenceId];
      if (!force && cached && Date.now() - cached.loadedAtMs < DETAIL_CACHE_TTL_MS) {
        setSelectedDetail(cached.detail);
        setDetailForId(evidenceId);
        return;
      }

      setDetailLoading(true);

      try {
        /*
         * EVID-008 — SELECTING A ROW IS NOT A DOWNLOAD. The first row is selected
         * for you, and this used to fetch /parts, /original, /report/latest and
         * /verification-package for it. Each of those issues a download URL and
         * records it on the custody chain, so opening the Library put downloads
         * on a record nobody touched. The inspector needs to know what exists,
         * which /artifacts/status answers with no custody effect. The URLs are
         * issued by the download actions, when someone asks.
         */
        const [
          evidenceRes,
          artifactsRes,
          workspaceRes,
        ] = await Promise.allSettled([
            apiFetch(`/v1/evidence/${evidenceId}`) as Promise<EvidenceResponse>,
            apiFetch(`/v1/evidence/${evidenceId}/artifacts/status`) as Promise<ArtifactStatusResponse>,
            // The workspace this record belongs to, as the SERVER resolved it.
            apiFetch(`/v1/evidence/${evidenceId}/review-workspace`) as Promise<{
              workspaceCapabilitySnapshot?: WorkspaceCapabilitySnapshot | null;
            }>,
          ]);

        const evidence =
          evidenceRes.status === "fulfilled" ? evidenceRes.value.evidence ?? null : null;
        const artifacts = artifactsRes.status === "fulfilled" ? artifactsRes.value : null;
        const detail: DetailWorkspaceState = {
          evidence,
          report: artifacts?.report?.available ? artifacts.report : null,
          verificationPackage: artifacts?.verificationPackage?.available
            ? artifacts.verificationPackage
            : null,
          capabilities:
            workspaceRes.status === "fulfilled"
              ? workspaceRes.value?.workspaceCapabilitySnapshot ?? null
              : null,
          caseName: getCaseName(evidence?.caseId ?? selectedListItem.caseId, caseMap),
        };

        detailCacheRef.current[evidenceId] = { detail, loadedAtMs: Date.now() };
        if (detailRequestRef.current !== requestId) return;
        setSelectedDetail(detail);
        setDetailForId(evidenceId);
      } catch (loadError) {
        const message =
          toSafeUserError(loadError, { message: "Failed to load review workspace" }).message;
        captureException(loadError, {
          feature: "web_evidence_library_detail_load",
          evidenceId,
        });
        if (detailRequestRef.current !== requestId) return;
        setDetailError(message);
      } finally {
        if (detailRequestRef.current === requestId) {
          setDetailLoading(false);
        }
      }
    },
    [caseMap, library.items]
  );

  useEffect(() => {
    void loadSupportData();
  }, [loadSupportData]);

  useEffect(() => {
    if (defaultSavedViewAppliedRef.current) {
      return;
    }
    // Wait for the saved views to arrive: deciding on the empty initial list
    // marked the default "applied" before it was ever read.
    if (!supportLoaded) {
      return;
    }

    // The list spans every workspace the caller belongs to; a default applies
    // only where it was saved (EVID-014).
    const defaultView = library.savedViews.find(
      (view) => view.isDefault && (view.teamId === null || view.teamId === activeSpaceId),
    );
    if (!defaultView) {
      defaultSavedViewAppliedRef.current = true;
      return;
    }

    const hasCustomFilters =
      JSON.stringify(filters) !== JSON.stringify(DEFAULT_FILTERS);
    if (hasCustomFilters) {
      defaultSavedViewAppliedRef.current = true;
      return;
    }

    defaultSavedViewAppliedRef.current = true;
    updateFilters({
      ...DEFAULT_FILTERS,
      ...defaultView.filters,
      scope: defaultView.scope,
    });
  }, [activeSpaceId, filters, library.savedViews, supportLoaded, updateFilters]);

  /**
   * B5A-F-01 — WHAT WAS SELECTED, PAGED OR CACHED BELONGS TO THE WORKSPACE
   * THAT WAS LEFT. The list requests name no team: they follow the active
   * workspace binding, so a switch changes the server's answer under a page
   * that stays mounted. Mirrors native `useWorkspaceChangeCount`: the tenant
   * generation (bumped only on a real workspace change) resets the cursor,
   * the bulk selection, the inspector, the detail cache, the KPIs and the
   * saved-view default, then the list and support data reload.
   */
  const lastGenerationRef = useRef(contextGeneration);
  useEffect(() => {
    if (lastGenerationRef.current === contextGeneration) return;
    lastGenerationRef.current = contextGeneration;
    detailCacheRef.current = {};
    detailRequestRef.current += 1;
    evidenceRequestRef.current += 1;
    defaultSavedViewAppliedRef.current = false;
    setCurrentCursor(null);
    setCursorHistory([]);
    setPageNumber(1);
    setSelectedIds(new Set());
    setSelectedId(null);
    setSelectedDetail(null);
    setDetailForId(null);
    setDetailError(null);
    setWorkspaceSummary(null);
    setLibrary({ cases: [], savedViews: [], items: [], pageInfo: null });
    setSupportLoaded(false);
    // PRO-E1-07 — the filters (or an applied team view) of the workspace that
    // was left do not stay in force: the new workspace starts from the
    // defaults, so its own default view applies.
    setFilters(DEFAULT_FILTERS);
    setDebouncedSearch(DEFAULT_FILTERS.search);
  }, [contextGeneration]);

  useEffect(() => {
    let cancelled = false;

    const run = async () => {
      setLoading(true);
      await loadLibraryPage(serverQuery);
      if (!cancelled) {
        setLoading(false);
      }
    };

    void run();

    return () => {
      cancelled = true;
    };
    // contextGeneration: a workspace switch is a server input even when the
    // query object is unchanged (B5A-F-01).
  }, [contextGeneration, loadLibraryPage, serverQuery]);

  const visibleItems = useMemo(() => {
    // Review and retention are server filters now, so the page is the result.
    const next = [...library.items];

    if (filters.sort === "priority") {
      next.sort((a, b) => {
        const aPriority = buildReviewPriority(a, a.id === selectedId ? selectedDetail : null);
        const bPriority = buildReviewPriority(b, b.id === selectedId ? selectedDetail : null);
        const order = { critical: 3, operational: 2, informational: 1, stable: 0 } as const;
        return order[bPriority.level] - order[aPriority.level];
      });
    }

    return next;
  }, [filters.sort, library.items, selectedDetail, selectedId]);

  /*
   * B5A-F-05 — NOTHING IS SELECTED FOR YOU. The first row used to be selected
   * on every load, and reading its detail (GET /v1/evidence/:id) issues
   * original URLs and records an EVIDENCE_VIEWED custody event for a record
   * nobody opened. The Inspector shows its "No record selected" state until a
   * person chooses a row; a selection that leaves the page is dropped.
   */
  useEffect(() => {
    if (selectedId && !loading && !visibleItems.some((item) => item.id === selectedId)) {
      setSelectedId(null);
    }
  }, [loading, selectedId, visibleItems]);

  useEffect(() => {
    if (!selectedId) {
      setSelectedDetail(null);
      setDetailForId(null);
      return;
    }

    void loadDetail(selectedId);
  }, [loadDetail, selectedId]);

  /**
   * Part 3 — activating a queue row selects that record AND opens the
   * Inspector. The checkbox/bulk selection is untouched by this path.
   */
  const selectRecord = useCallback((evidenceId: string) => {
    setSelectedId(evidenceId);
    openInspector();
  }, [openInspector]);

  /**
   * Part 3 — closing returns focus to the row that opened the Inspector so
   * keyboard users are never dropped at the top of the document. The active
   * record and the bulk selection both survive the close.
   */
  const closeInspector = useCallback(() => {
    dismissInspector();
    if (typeof document === "undefined") return;
    const trigger = selectedId
      ? document.querySelector<HTMLElement>(`[data-evidence-row-title="${CSS.escape(selectedId)}"]`)
      : null;
    trigger?.focus();
  }, [dismissInspector, selectedId]);

  const refreshCurrentScope = async () => {
    setRefreshing(true);
    detailCacheRef.current = {};

    await Promise.allSettled([loadSupportData(true), loadLibraryPage(serverQuery)]);

    if (selectedId) {
      await loadDetail(selectedId, true);
    }

    setRefreshing(false);
  };

  const selectedItem = useMemo(
    () => visibleItems.find((item) => item.id === selectedId) ?? null,
    [selectedId, visibleItems]
  );

  /**
   * Phase EVIDENCE-LIBRARY-DATA-ACCURACY — informational metric cards.
   *
   * The cards are read-only — they do NOT apply filters when clicked
   * (the EvidenceMetrics component renders plain divs, not buttons).
   * The page's filtering happens in the dropdown filter row + saved
   * views, unchanged from before.
   *
   * Each card's `detail` line carries the source scope so the user
   * never reads a page-loaded count as a workspace total:
   *
   *   "Workspace total · {scope}"  — backend `/v1/evidence/library-summary`
   *   "On this page"               — derived from `visibleItems`
   *   "Package readiness unavailable" — backend summary failed; we
   *                                     do NOT fall back to
   *                                     `latestReportVersion`
   *                                     because that is a proxy that
   *                                     misreports records whose
   *                                     report succeeded but whose
   *                                     package generation failed.
   */
  const metrics = useMemo(() => {
    const usingWorkspaceTotal = workspaceSummary !== null;
    // PRO-E1-10 — the card says what the number counts: the summary is for the
    // scope and filters in use (Trash, Archived, a search), so it is labelled
    // from that scope and says "matching current filters" when any is set,
    // instead of a static "Active records · Workspace total".
    const summaryScope =
      (workspaceSummary as { scope?: string } | null)?.scope ?? serverQuery.scope;
    const summaryNarrowed =
      Array.from(new URLSearchParams(buildEvidenceLibrarySummaryPath(serverQuery).split("?")[1] ?? "").keys()).length > 1;
    const recordsLabel =
      summaryScope === "trash"
        ? "Records in Trash"
        : summaryScope === "archived"
          ? "Archived records"
          : summaryScope === "active"
            ? "Active records"
            : "Records";
    const workspaceTotalDetail = "Workspace total";
    const workspaceScopeDetail = summaryNarrowed ? "Matching current filters" : workspaceTotalDetail;
    const pageScopeDetail = "On this page";

    // Page-derived (safe fallbacks for non-package values).
    const pageReviewReadyCount = visibleItems.filter((item) => Boolean(item.reviewReadyAtUtc)).length;
    const pageMultipartCount = visibleItems.filter((item) => item.itemCount > 1).length;
    const pageProtectedCount = visibleItems.filter(
      (item) => storageProtectionClassOf(item.storage) === "PROTECTED",
    ).length;
    const pageUnassignedCount = visibleItems.filter((item) => !item.caseId).length;

    // Card 1 — Total active records. Workspace total when available,
    // else fall through to the existing list-response totalCount, else
    // the current page count (clearly labelled).
    const activeRecordsCard = usingWorkspaceTotal
      ? {
          label: recordsLabel,
          value: String(workspaceSummary.totalActiveRecords),
          detail: workspaceScopeDetail,
        }
      : typeof library.totalCount === "number"
        ? {
            label: "Active records",
            value: String(library.totalCount),
            detail: "Workspace total",
          }
        : {
            label: "Active records",
            value: String(visibleItems.length),
            detail: pageScopeDetail,
          };

    // Card 2 — Reports ready. Workspace via real `reports.some` count.
    // Page fallback via `latestReportVersion` (the list field IS the
    // report-version count, so the proxy is honest here — the issue
    // was only with PACKAGE readiness).
    const reportsReadyCard = usingWorkspaceTotal
      ? {
          label: "Reports ready",
          value: String(workspaceSummary.reportsReadyCount),
          tone: "success" as const,
          detail: workspaceScopeDetail,
        }
      : {
          label: "Reports ready",
          value: String(visibleItems.filter((item) => item.reportReady === true).length),
          tone: "success" as const,
          detail: pageScopeDetail,
        };

    // Card 3 — Verification packages ready. THIS IS THE
    // LOAD-BEARING ACCURACY FIX. We refuse to fall back to a
    // `latestReportVersion` proxy because report-ready does not
    // imply package-ready (failure mode: report succeeds, package
    // generation fails). When the backend summary is unavailable,
    // we surface that honestly.
    const packagesReadyCard = usingWorkspaceTotal
      ? {
          label: "Verification packages ready",
          value: String(workspaceSummary.packagesReadyCount),
          tone: "success" as const,
          detail: workspaceScopeDetail,
        }
      : {
          label: "Verification packages ready",
          value: "—",
          detail: "Package readiness unavailable",
        };

    // Card 4 — Verification packages missing. Same accuracy rule.
    const packagesMissingCard = usingWorkspaceTotal
      ? {
          label: "Verification packages missing",
          value: String(workspaceSummary.packagesMissingCount),
          tone: workspaceSummary.packagesMissingCount > 0
            ? ("warning" as const)
            : ("default" as const),
          detail: "Requires attention",
        }
      : {
          label: "Verification packages missing",
          value: "—",
          detail: "Package readiness unavailable",
        };

    // Card 5 — Storage protection. Workspace mirrors the list
    // mapper's `storage.verified` predicate (OR of objectLockMode /
    // retainUntil / legalHold). Page fallback uses the same field.
    const storageProtectedCard = usingWorkspaceTotal
      ? {
          label: "Retention-locked records",
          value: String(workspaceSummary.storageProtectedCount),
          detail: "Object Lock or legal hold",
        }
      : {
          label: "Retention-locked records",
          value: String(pageProtectedCount),
          detail: "Object Lock or legal hold",
        };

    // Card 6 — Multipart packages. Workspace via real
    // `parts.some(partIndex > 0)`. Page fallback via `itemCount > 1`.
    const multipartCard = usingWorkspaceTotal
      ? {
          label: "Multipart packages",
          value: String(workspaceSummary.multipartCount),
          detail: "Active batches",
        }
      : {
          label: "Multipart packages",
          value: String(pageMultipartCount),
          detail: "Active batches",
        };

    // Card 7 — records with no case linkage. T-064 (stage C): these are
    // RECORDS, not unassigned reviews, and the label says so.
    const unassignedCard = usingWorkspaceTotal
      ? {
          label: EVIDENCE_LIBRARY_RECORD_FIGURE_COPY.notInCase.label,
          value: String(workspaceSummary.unassignedCount),
          detail: EVIDENCE_LIBRARY_RECORD_FIGURE_COPY.notInCase.caption,
        }
      : {
          label: EVIDENCE_LIBRARY_RECORD_FIGURE_COPY.notInCase.label,
          value: String(pageUnassignedCount),
          detail: EVIDENCE_LIBRARY_RECORD_FIGURE_COPY.notInCase.caption,
        };

    // Card 8 — Review-ready markers (page only — no equivalent
    // workspace metric is needed for the operational view and the
    // existing list field is reliable per row).
    const reviewReadyCard = {
      label: EVIDENCE_LIBRARY_RECORD_FIGURE_COPY.reviewReadyMarker.label,
      value: String(pageReviewReadyCount),
      // The queue the operator acts on next — the target gives this value the
      // brand accent. Semantics unchanged: it is still the page-derived
      // review-ready marker count.
      tone: "accent" as const,
      detail: pageScopeDetail,
    };

    return [
      activeRecordsCard,
      reportsReadyCard,
      packagesReadyCard,
      packagesMissingCard,
      storageProtectedCard,
      multipartCard,
      unassignedCard,
      reviewReadyCard,
    ];
  }, [library.totalCount, visibleItems, workspaceSummary, serverQuery]);

  const pageLabel = useMemo(() => `Page ${pageNumber}`, [pageNumber]);
  const resultsLabel = useMemo(() => {
    if (typeof library.totalCount === "number") {
      return `${visibleItems.length} loaded of ${library.totalCount}`;
    }

    return `${visibleItems.length} page results`;
  }, [library.totalCount, visibleItems.length]);

  const allCurrentPageSelected = useMemo(
    () => visibleItems.length > 0 && visibleItems.every((item) => selectedIds.has(item.id)),
    [selectedIds, visibleItems]
  );

  // COMMERCIAL AUTHORITY (2026-09-03) — a saved view named "Team view: X"
  // needs a workspace IDENTITY, not a commercial subject. This read the
  // billing aggregate's `workspaces.teams`, which meant fetching every plan,
  // storage figure and seat count the caller has in order to put two names in
  // a menu. The envelope already carries the canonical owned-workspace list.
  // B2A-F-09 / B5B-F-303 (A2-14) — a Viewer is offered no "Team view": the
  // API refuses a shared view from a role without evidence.update_metadata
  // (403), so their only option — a personal view (teamId null) — works.
  const teamOptions = useMemo(
    () =>
      // PRO-E1-08 (WS-ENT) — an ADMIN/MEMBER of someone else's workspace may
      // publish a team view there (the API allows any writer), but only OWNED
      // workspaces were listed. The ACTIVE workspace is offered too when the
      // caller's role may share in it.
      [
        ...(envelope?.contextOptions?.ownedWorkspaces ?? []).map((workspace) => ({
          id: workspace.workspaceId,
          name: workspace.name ?? "Workspace",
        })),
        ...(activeSpaceId &&
        !(envelope?.contextOptions?.ownedWorkspaces ?? []).some((w) => w.workspaceId === activeSpaceId) &&
        envelope?.contextOptions?.personalSpace?.workspaceId !== activeSpaceId
          ? [{ id: activeSpaceId, name: envelope?.activeSpace?.displayName ?? "Workspace" }]
          : []),
      ].filter((workspace) => mayShareSavedViewsIn(envelope, workspace.id)),
    [envelope, activeSpaceId]
  );

  /**
   * B5A-F-07 — a refused saved-view write is STATED (terms 428, a MEMBER
   * editing a team view 403, …) and then rethrown so the menu keeps its
   * dialog open instead of acting as if the write landed.
   */
  const reportSavedViewFailure = useCallback(
    (err: unknown, fallback: string): never => {
      addToast(toSafeUserError(err, { message: fallback }).message, "error");
      throw err;
    },
    [addToast]
  );

  const applySavedView = useCallback(
    (view: EvidenceSavedView) => {
      updateFilters({
        ...DEFAULT_FILTERS,
        ...view.filters,
        scope: view.scope,
      });
      addToast(`Loaded saved view: ${view.name}`, "success");
    },
    [addToast, updateFilters]
  );

  const createSavedView = useCallback(
    async ({
      name,
      description,
      isDefault,
      teamId,
    }: {
      name: string;
      description: string;
      isDefault: boolean;
      teamId?: string | null;
    }) => {
      const response = (await apiFetch("/v1/evidence/saved-views", {
        method: "POST",
        body: JSON.stringify({
          name,
          description: description || null,
          isDefault,
          teamId: teamId ?? null,
          scope: filters.scope,
          sortKey: filters.sort,
          filters,
        }),
      }).catch((err) =>
        reportSavedViewFailure(err, "The saved view could not be saved."),
      )) as EvidenceSavedViewsResponse;

      if (response.savedView) {
        setLibrary((current) => ({
          ...current,
          savedViews: [response.savedView!, ...current.savedViews.filter((view) => view.id !== response.savedView!.id)],
        }));
        addToast("Saved view created", "success");
      }
    },
    [addToast, filters, reportSavedViewFailure]
  );

  const updateSavedView = useCallback(
    async (id: string, input: { name?: string; description?: string; isDefault?: boolean }) => {
      const response = (await apiFetch(`/v1/evidence/saved-views/${id}`, {
        method: "PATCH",
        body: JSON.stringify(input),
      }).catch((err) =>
        reportSavedViewFailure(err, "The saved view could not be updated."),
      )) as EvidenceSavedViewsResponse;

      if (response.savedView) {
        setLibrary((current) => ({
          ...current,
          savedViews: current.savedViews.map((view) => {
            if (response.savedView?.isDefault && view.id !== response.savedView.id && view.teamId === response.savedView.teamId) {
              return { ...view, isDefault: false };
            }
            return view.id === response.savedView?.id ? response.savedView : view;
          }),
        }));
        addToast("Saved view updated", "success");
      }
    },
    [addToast, reportSavedViewFailure]
  );

  const deleteSavedView = useCallback(
    async (id: string) => {
      await apiFetch(`/v1/evidence/saved-views/${id}`, { method: "DELETE" }).catch((err) =>
        reportSavedViewFailure(err, "The saved view could not be deleted."),
      );
      setLibrary((current) => ({
        ...current,
        savedViews: current.savedViews.filter((view) => view.id !== id),
      }));
      addToast("Saved view deleted", "success");
    },
    [addToast, reportSavedViewFailure]
  );

  const setDefaultSavedView = useCallback(
    async (id: string) => {
      const response = (await apiFetch(`/v1/evidence/saved-views/${id}/default`, {
        method: "POST",
      }).catch((err) =>
        reportSavedViewFailure(err, "The default saved view could not be changed."),
      )) as EvidenceSavedViewsResponse;

      if (response.savedView) {
        setLibrary((current) => ({
          ...current,
          savedViews: current.savedViews.map((view) =>
            view.teamId === response.savedView?.teamId
              ? { ...view, isDefault: view.id === response.savedView.id }
              : view
          ),
        }));
        addToast("Default saved view updated", "success");
      }
    },
    [addToast, reportSavedViewFailure]
  );

  const toggleSelected = useCallback((id: string, checked: boolean) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (checked) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });
  }, []);

  const toggleSelectAllCurrentPage = useCallback(
    (checked: boolean) => {
      setSelectedIds((current) => {
        const next = new Set(current);
        visibleItems.forEach((item) => {
          if (checked) {
            next.add(item.id);
          } else {
            next.delete(item.id);
          }
        });
        return next;
      });
    },
    [visibleItems]
  );

  const clearSelection = useCallback(() => {
    setSelectedIds(new Set());
  }, []);

  /**
   * The selection after a bulk action reported a TERMINAL result.
   *
   * Total success narrows it to nothing; a partial result keeps exactly the
   * records the server refused, so the operator can read the reason and retry
   * that set without re-selecting it. A refused request never reaches here —
   * the selection survives it untouched.
   */
  const resolveSelectionAfterBulk = useCallback((remainingIds: string[]) => {
    setSelectedIds(new Set(remainingIds));
  }, []);

  const openRecord = (evidenceId: string) => {
    router.push(`/evidence/${evidenceId}`);
  };

  const downloadReport = async (evidenceId: string) => {
    // F-P1-04 — the tab opens IN the click, before the await; a blocked tab
    // is said, never reported as "downloaded".
    const pending = openPendingArtifactWindow();
    try {
      const data = (await apiFetch(`/v1/evidence/${evidenceId}/report/latest`)) as ReportResponse;
      if (!data?.url) {
        pending.close();
        addToast("Report not available", "info");
        return;
      }
      if (pending.assign(data.url) === "blocked") addToast(ARTIFACT_WINDOW_BLOCKED_MESSAGE, "error");
      else addToast("Report opened in a new tab", "success");
    } catch (downloadError) {
      pending.close();
      // UC-OUT-004 — the same refusal vocabulary as Evidence Detail; bounded
      // refusals are outcomes and file no Sentry issue.
      const feedback = describeReportDownloadFailure(downloadError);
      if (feedback.report) {
        captureException(downloadError, {
          feature: "web_evidence_library_download_report_second_pass",
          evidenceId,
        });
      }
      addToast(feedback.message, feedback.tone);
    }
  };

  const downloadVerificationPackage = async (evidenceId: string) => {
    try {
      const data = (await apiFetch(
        `/v1/evidence/${evidenceId}/verification-package`
      )) as VerificationPackageResponse;
      if (!data?.url) {
        addToast("Verification package not available", "info");
        return;
      }
      startPackageDownload(data.url, `verification-package-${evidenceId}.zip`);
      addToast("Verification package download requested", "success");
    } catch (downloadError) {
      captureException(downloadError, {
        feature: "web_evidence_library_download_package_second_pass",
        evidenceId,
      });
      addToast("Failed to download verification package", "error");
    }
  };

  // ET-PKG-07 — the library no longer copies /verify/<record id>: a record's
  // id is not a public link. It opens the record's verification page
  // controls (disclosure, access and secure reviewer shares).
  const openVerificationLinks = (evidenceId: string) => {
    router.push(evidenceVerificationPageHref(evidenceId));
  };

  const runBulkAction = useCallback(
    async (
      action: EvidenceBulkAction,
      caseId?: string
    ): Promise<EvidenceBulkActionResponse> => {
      const evidenceIds = Array.from(selectedIds);
      // THE SHARED CONTRACT builds the body. This used to serialise
      // `caseId: caseId ?? null`, and the API's schema declares `caseId`
      // optional but NOT nullable — so every action without a target case
      // (Archive above all) was rejected with a 400 before a single record was
      // read. The builder omits an absent optional and de-duplicates the ids.
      const response = (await apiFetch("/v1/evidence/bulk", {
        method: "POST",
        body: JSON.stringify(
          buildEvidenceBulkRequest({ action, evidenceIds, caseId }),
        ),
      })) as EvidenceBulkActionResponse;

      if (response.csv) {
        const blob = new Blob([response.csv], { type: "text/csv;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = response.fileName ?? "evidence-metadata.csv";
        anchor.click();
        URL.revokeObjectURL(url);
      }

      if (Array.isArray(response.items) && response.items.length > 0) {
        setLibrary((current) => {
          const updates = new Map(response.items?.map((item) => [item.id, item] as const));
          return {
            ...current,
            items: current.items.map((item) => updates.get(item.id) ?? item),
          };
        });
      }

      if (action !== "EXPORT_METADATA_CSV") {
        await loadLibraryPage(serverQuery);
      }

      if (selectedId && selectedIds.has(selectedId)) {
        delete detailCacheRef.current[selectedId];
        await loadDetail(selectedId, true);
      }

      const summaryMessage =
        response.failedCount > 0
          ? `${response.successCount} completed, ${response.failedCount} failed`
          : `${response.successCount} records updated`;
      addToast(summaryMessage, response.failedCount > 0 ? "warning" : "success");

      return response;
    },
    [addToast, loadDetail, loadLibraryPage, selectedId, selectedIds, serverQuery]
  );

  const goToPreviousPage = () => {
    if (cursorHistory.length === 0) return;

    const previousCursor = cursorHistory[cursorHistory.length - 1] ?? null;
    setCursorHistory((current) => current.slice(0, -1));
    setCurrentCursor(previousCursor);
    setPageNumber((current) => Math.max(1, current - 1));
    // B5A-F-02 — eligibility and counts are computed over the visible page,
    // so a selection may not outlive it (as updateFilters already does).
    setSelectedIds(new Set());
  };

  const goToNextPage = () => {
    if (!library.pageInfo?.nextCursor) return;

    setCursorHistory((current) => [...current, currentCursor]);
    setCurrentCursor(library.pageInfo.nextCursor);
    setPageNumber((current) => current + 1);
    setSelectedIds(new Set());
  };

  // T-112 (ARCH-04) — the QueueSelectionPreview reviewer-assignment and
  // due-date rows follow the plan that sells review assignments
  // (`planFeatures.reviewerOperationsIncluded`: Team and Enterprise), not the
  // Enterprise surface flag: Team runs on a Personal Workspace and assigns
  // reviewers there. A plan without reviewer operations (Free, Pro) hides the
  // rows — the owner IS the reviewer. Server-projected boolean only; backend
  // authorization is unchanged.
  const canSeeReviewerOps = usePlanFeatureGate("reviewerOperationsIncluded");

  return (
    <PageShell className="evidence-library-page" data-evidence-library-page>
      {/* Part 3 — the Inspector is a FULL-HEIGHT right rail beside the whole
          page, not a column beside the queue list. The reference shows it
          starting level with the top bar, spanning header, KPIs and queue. */}
      <div
        className="evidence-library-layout"
        data-inspector={inspectorOpen && !compactInspector ? "open" : "closed"}
      >
      <div className="evidence-library-shell">
        <EvidenceLibraryHeader
          refreshing={refreshing}
          onRefresh={refreshCurrentScope}
          canCreateCase={envelope?.planFeatures?.casesIncluded !== false}
        />
        {/* The full-width "HELP · EVIDENCE INTEGRITY" bar is not part of the
            approved Evidence Library composition and made the page read as a
            mix of two designs. The ContextualHelp CAPABILITY is unchanged and
            still mounted on every other surface that registers help content;
            only this page's bar is gone. */}
        <EvidenceMetrics items={metrics} />
        <ActiveTrustFilterChips
          filters={filters}
          onClear={(key) =>
            updateFilters({
              ...filters,
              [key]: key === "type" || key === "status" ? "all" : "all",
            })
          }
        />
        <EvidenceFilters
          value={filters}
          onChange={updateFilters}
          headerActions={
            <SavedViewsMenu
              // PRO-E1-07 — personal views everywhere; team views only in their workspace.
              views={library.savedViews.filter((view) => view.teamId === null || view.teamId === activeSpaceId)}
              teamOptions={teamOptions}
              currentUserId={envelope?.user?.id ?? null}
              onApplyView={applySavedView}
              onCreateView={createSavedView}
              onUpdateView={updateSavedView}
              onDeleteView={deleteSavedView}
              onSetDefault={setDefaultSavedView}
            />
          }
        />

        <div
          className="evidence-library-main"
          data-inspector={inspectorOpen && !compactInspector ? "open" : "closed"}
        >
          <EvidenceList
            items={visibleItems}
            loading={loading}
            error={error}
            selectedId={selectedId}
            caseMap={caseMap}
            currentScope={filters.scope}
            pageLabel={pageLabel}
            resultsLabel={resultsLabel}
            toolbar={
              selectedIds.size > 0 ? (
                <BulkActionsToolbar
                  selectedCount={selectedIds.size}
                  selectedItems={visibleItems.filter((item) => selectedIds.has(item.id))}
                  availableCases={library.cases}
                  onClear={clearSelection}
                  onRun={runBulkAction}
                  /* The selection is narrowed ONLY by an accepted terminal
                     result: empty after a total success, the failed ids after
                     a partial one, untouched when the request was refused. */
                  onSelectionResolved={resolveSelectionAfterBulk}
                />
              ) : null
            }
            selectedIds={selectedIds}
            allCurrentPageSelected={allCurrentPageSelected}
            hasNextPage={Boolean(library.pageInfo?.hasMore && library.pageInfo?.nextCursor)}
            hasPreviousPage={cursorHistory.length > 0}
            onSelect={selectRecord}
            onToggleSelected={toggleSelected}
            onToggleSelectAllCurrentPage={toggleSelectAllCurrentPage}
            onRetry={refreshCurrentScope}
            onPrevPage={goToPreviousPage}
            onNextPage={goToNextPage}
          />
        </div>
      </div>

      {/* ONE Inspector. `presentation` chooses the host — the desktop
          right-hand rail, or the canonical dialog on compact widths. There is
          no second mobile implementation. */}
      {expansionCopy.text(inspectorOpen ? (
        <QueueSelectionPreview
          presentation={compactInspector ? "hosted" : "panel"}
          item={selectedItem}
          detail={detailForId === selectedId ? selectedDetail : null}
          loading={
            Boolean(selectedId) && !detailError && (detailLoading || detailForId !== selectedId)
          }
          error={detailError}
          caseName={selectedItem?.caseId ? getCaseName(selectedItem.caseId, caseMap) : null}
          canSeeReviewerOps={canSeeReviewerOps}
          onClose={closeInspector}
          onOpenRecord={() => (selectedItem ? openRecord(selectedItem.id) : undefined)}
          onDownloadReport={() => (selectedItem ? void downloadReport(selectedItem.id) : undefined)}
          onDownloadVerificationPackage={() =>
            selectedItem ? void downloadVerificationPackage(selectedItem.id) : undefined
          }
          onManageVerificationLinks={() =>
            selectedItem ? openVerificationLinks(selectedItem.id) : undefined
          }
        />
      ) : null)}
    </div>
    </PageShell>
  );
}
