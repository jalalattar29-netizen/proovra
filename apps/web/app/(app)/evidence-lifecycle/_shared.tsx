"use client"; import { OwnedPresentationLabel } from "../../../lib/owned-presentation-copy";
import { useEvidenceCopy as useExpansionCopy } from "../../../lib/evidence-copy/use-evidence-copy";

/**
 * Shared UI primitives for the /evidence-lifecycle/* subtree.
 *
 * This module is FILE-PRIVATE to the segment (underscore prefix means
 * Next.js does NOT treat it as a route). It exists to eliminate the
 * 6× duplicated `applyDenial()` helper and to standardize loading,
 * empty, error, and denial banner appearance across all 7 pages.
 *
 * Hard rules followed:
 *   - No new lifecycle system. No v2. No new routes.
 *   - No data fetches in this module.
 *   - No mutations.
 *   - Pure presentation + a single error-mapping helper.
 *
 * Why a single module:
 *   - Before: each of /retention, /legal-holds, /archive, /destruction,
 *     /webhooks, /chain-transfers reimplemented PermissionDenialState +
 *     applyDenial() inline (40 lines × 6 files = 240 lines of drift bait).
 *     Tiny copy diffs between pages produced inconsistent operator UX.
 *   - After: one resolver, one banner, one skeleton, one empty state,
 *     one ErrorBoundary. Every page reads the same.
 */

import {
  Component,
  type ErrorInfo,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import { isApiResponseError } from "../../../lib/api";
// PHASE 7 §10.7/§10.G — tenant-aware lifecycle fetch (re-scope on switch).
import { usePlatformContext } from "../../../lib/platform-context";
import {
  isKnownPermission,
  permissionRequiredDetail,
} from "../../../lib/labels/governanceReviewLabels";

// ---------------------------------------------------------------------------
// 1. Denial / error → resolved UI state
// ---------------------------------------------------------------------------

export interface LifecycleDenial {
  /** Canonical denial code. */
  denial:
    | "ENTITLEMENT_REQUIRED"
    | "PERMISSION_REQUIRED"
    | "FORBIDDEN"
    | "AUTHENTICATION_REQUIRED"
    | "VALIDATION_FAILED"
    | "ACTION_REFUSED"
    | "UNKNOWN_ERROR";
  /** Human-readable title for the banner. */
  title: string;
  /** Optional supporting text. */
  detail?: string;
  /**
   * The permission key the server named on `PERMISSION_REQUIRED`, kept only
   * when it is in the shared catalog. Rendered through its label, never raw.
   */
  requiredPermission?: string;
  /** Optional missing entitlement key. */
  missingFeature?: string;
  /** True when this is a "no data yet" / non-fatal degraded state. */
  isDegraded?: boolean;
}

interface LooseErrorShape {
  statusCode?: number;
  code?: string;
  message?: string;
  details?: Record<string, unknown>;
}

function extractDenialDetails(
  details: Record<string, unknown> | undefined,
): { denial: string | null; permission: string | undefined; feature: string | undefined } {
  if (!details) return { denial: null, permission: undefined, feature: undefined };
  const denial = typeof details.denial === "string" ? details.denial : null;
  // Only a key from the shared permission catalog survives.
  const permission = isKnownPermission(details.permission)
    ? details.permission
    : undefined;
  const feature =
    typeof details.entitlement === "string"
      ? (details.entitlement as string)
      : typeof details.requiredEntitlement === "string"
        ? (details.requiredEntitlement as string)
        : undefined;
  return { denial, permission, feature };
}

/**
 * D63 — the destruction queue's bounded refusals. A 404/409 here is a decision
 * about one request, not a broken section, so it gets its own words.
 */
const ACTION_REFUSAL_COPY: Readonly<Record<string, { title: string; detail: string }>> = {
  DESTRUCTION_REQUEST_NOT_FOUND: {
    title: "That destruction request no longer exists",
    detail: "Reload the queue; the request may have been removed or belongs to another workspace.",
  },
  DESTRUCTION_REQUEST_NOT_APPROVED: {
    title: "Not approved yet",
    detail: "Every required approver must approve the request before it can be executed.",
  },
  DESTRUCTION_BLOCKED_BY_LEGAL_HOLD: {
    title: "Blocked by a legal hold",
    detail: "A legal hold now covers a record in this request, so nothing was destroyed. The request is marked failed.",
  },
  DESTRUCTION_REQUEST_NOT_EXECUTED: {
    title: "Not executed yet",
    detail: "A certificate is issued only after the request has been executed.",
  },
};

function actionRefusal(status: number | undefined, denial: string | null): LifecycleDenial | null {
  if ((status !== 404 && status !== 409) || !denial) return null;
  const copy = ACTION_REFUSAL_COPY[denial];
  return copy ? { denial: "ACTION_REFUSED", ...copy } : null;
}

/**
 * Map ANY caught value into a non-throwing LifecycleDenial. Tolerates:
 *   - ApiError (the canonical client error type)
 *   - Plain objects with statusCode / details (some legacy fetches)
 *   - Plain Error instances
 *   - Strings, undefined, null (defensive — never throws)
 */
export function resolveLifecycleError(err: unknown): LifecycleDenial | null {
  if (err === null || err === undefined) return null;

  // Canonical client error.
  if (isApiResponseError(err)) {
    const { denial, permission, feature } = extractDenialDetails(err.details);
    if (err.statusCode === 403 && denial === "ENTITLEMENT_REQUIRED") {
      return {
        denial: "ENTITLEMENT_REQUIRED",
        title: "Entitlement required",
        detail: feature
          ? `This section needs the ${feature} entitlement on the active workspace.`
          : "This section needs an additional entitlement on the active workspace.",
        missingFeature: feature,
      };
    }
    if (err.statusCode === 403 && denial === "PERMISSION_REQUIRED") {
      return {
        denial: "PERMISSION_REQUIRED",
        title: "Permission required",
        detail: permissionRequiredDetail(permission),
        requiredPermission: permission,
      };
    }
    if (err.statusCode === 401) {
      return {
        denial: "AUTHENTICATION_REQUIRED",
        title: "Please sign in",
        detail: "Your session expired. Reload to sign in again.",
      };
    }
    if (err.statusCode === 403) {
      return {
        denial: "FORBIDDEN",
        title: "Not available for this workspace",
        detail:
          "This lifecycle section is not enabled here, or your role doesn't have permission.",
      };
    }
    const refusedApi = actionRefusal(err.statusCode, denial);
    if (refusedApi) return refusedApi;
    if (err.statusCode === 422 || err.statusCode === 400) {
      return {
        denial: "VALIDATION_FAILED",
        title: "Request was rejected",
        detail: "The request body did not pass validation.",
      };
    }
    // 503 SCHEMA_NOT_READY → degraded (admin-safe wording, no Prisma leak)
    if (err.statusCode === 503) {
      return {
        denial: "UNKNOWN_ERROR",
        title: "Lifecycle data is being prepared",
        detail:
          "A schema readiness check is still running on this environment. Try again in a moment.",
        isDegraded: true,
      };
    }
    return {
      denial: "UNKNOWN_ERROR",
      title: "Could not load this section",
      detail: "An unexpected backend response was returned.",
    };
  }

  // Loose shape (legacy fetch helpers, non-ApiError throws).
  if (typeof err === "object") {
    const e = err as LooseErrorShape;
    const { denial, permission, feature } = extractDenialDetails(e.details);
    if (e.statusCode === 403 && denial === "ENTITLEMENT_REQUIRED") {
      return {
        denial: "ENTITLEMENT_REQUIRED",
        title: "Entitlement required",
        missingFeature: feature,
        detail: feature
          ? `This section needs the ${feature} entitlement on the active workspace.`
          : undefined,
      };
    }
    if (e.statusCode === 403 && denial === "PERMISSION_REQUIRED") {
      return {
        denial: "PERMISSION_REQUIRED",
        title: "Permission required",
        detail: permissionRequiredDetail(permission),
        requiredPermission: permission,
      };
    }
    if (e.statusCode === 401) {
      return {
        denial: "AUTHENTICATION_REQUIRED",
        title: "Please sign in",
      };
    }
    if (e.statusCode === 403) {
      return { denial: "FORBIDDEN", title: "Not available for this workspace" };
    }
    const refusedLoose = actionRefusal(e.statusCode, denial);
    if (refusedLoose) return refusedLoose;
  }

  // String / undefined / arbitrary throws.
  return {
    denial: "UNKNOWN_ERROR",
    title: "Could not load this section",
    detail: typeof err === "string" ? err : undefined,
  };
}

// ---------------------------------------------------------------------------
// 2. Denial banner
// ---------------------------------------------------------------------------

const DENIAL_PALETTE: Record<
  LifecycleDenial["denial"],
  { bg: string; border: string; text: string }
> = {
  ENTITLEMENT_REQUIRED: { bg: "#fef3c7", border: "#fcd34d", text: "#78350f" },
  PERMISSION_REQUIRED: { bg: "#fef3c7", border: "#fcd34d", text: "#78350f" },
  FORBIDDEN: { bg: "#fef3c7", border: "#fcd34d", text: "#78350f" },
  AUTHENTICATION_REQUIRED: { bg: "#eff6ff", border: "#bfdbfe", text: "#1e3a8a" },
  VALIDATION_FAILED: { bg: "#fef2f2", border: "#fecaca", text: "#7f1d1d" },
  // A decision about one request (D63), toned like the other refusals.
  ACTION_REFUSED: { bg: "#fef3c7", border: "#fcd34d", text: "#78350f" },
  UNKNOWN_ERROR: { bg: "#fef2f2", border: "#fecaca", text: "#7f1d1d" },
};

/**
 * PV-STATE-001 — WHAT is missing and WHO can grant it, in product language.
 *
 * The copy lives in lib/labels/governanceReviewLabels so the exchange /
 * packaging / policy pages outside this segment say the same words; it is
 * re-exported here for the lifecycle pages.
 */
export { permissionRequiredDetail };

/** An entitlement key rendered as words ("FEATURE_LEGAL_HOLD" -> "legal hold"). */
export function entitlementLabel(key: string): string {
  return key
    .replace(/^FEATURE_/i, "")
    .replace(/[_.]+/g, " ")
    .trim()
    .toLowerCase();
}

export function DenialBanner({ denial }: { denial: LifecycleDenial }) {
  const expansionCopy = useExpansionCopy();
  const palette = DENIAL_PALETTE[denial.denial];
  return (
    <div data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      role="alert"
      data-lifecycle-denial={denial.denial}
      data-permission-denied={denial.denial}
      style={{
        padding: 12,
        background: palette.bg,
        border: `1px solid ${palette.border}`,
        borderRadius: 10,
        color: palette.text,
        fontSize: 13,
        marginBottom: 12,
      }}
    >
      <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ display: "block", marginBottom: 2 }}>{expansionCopy.text(denial.title)}</strong>
      {expansionCopy.text(denial.detail ? <div style={{ fontSize: 12 }}>{expansionCopy.text(denial.detail)}</div> : null)}
      {expansionCopy.text(denial.denial === "PERMISSION_REQUIRED" ? (
        <div
          style={{ fontSize: 12, marginTop: 4 }}
          data-required-permission={denial.requiredPermission ?? ""}
        >
          <a data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} href="/security-center/identity">{expansionCopy.text("Open Security Center")}</a>
        </div>
      ) : null)}
      {expansionCopy.text(denial.missingFeature ? (
        <div style={{ fontSize: 12, marginTop: 4 }} data-missing-entitlement={denial.missingFeature}>{expansionCopy.text("This workspace's plan does not include ")}{expansionCopy.text(entitlementLabel(denial.missingFeature))}{expansionCopy.text(".")}</div>
      ) : null)}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 3. Loading skeleton (inline — for in-page section refresh)
// ---------------------------------------------------------------------------

export function SectionLoadingSkeleton({ rows = 3 }: { rows?: number }) {
  const expansionCopy = useExpansionCopy();
  const bar = {
    background: "linear-gradient(90deg, #f1f5f9 25%, #e2e8f0 37%, #f1f5f9 63%)",
    backgroundSize: "400% 100%",
    animation: "lifecycle-shimmer 1.4s ease infinite",
    borderRadius: 6,
    height: 14,
  } as const;
  return (
    <div data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} data-lifecycle-section-loading style={{ padding: 8 }}>
      {expansionCopy.text(Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr 1fr 80px",
            gap: 12,
            padding: "8px 0",
            borderBottom: "1px solid #f1f5f9",
          }}
        >
          <div style={{ ...bar, width: "80%" }} />
          <div style={{ ...bar, width: "60%" }} />
          <div style={{ ...bar, width: "70%" }} />
          <div style={{ ...bar, width: "100%" }} />
        </div>
      )))}
      <style>{`@keyframes lifecycle-shimmer { 0% { background-position: 100% 50%; } 100% { background-position: 0% 50%; } }`}</style>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 4. Empty state
// ---------------------------------------------------------------------------

export function EmptyState({
  title,
  hint,
  cta,
}: {
  title: string;
  hint?: string;
  cta?: ReactNode;
}) {
  const expansionCopy = useExpansionCopy();
  return (
    <div data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      data-lifecycle-empty-state
      style={{
        padding: "24px 16px",
        textAlign: "center",
        color: "#475569",
        background: "rgba(15,23,42,0.02)",
        border: "1px dashed rgba(15,23,42,0.12)",
        borderRadius: 10,
      }}
    >
      <strong style={{ display: "block", color: "#0f172a", fontSize: 14, marginBottom: 4 }}>
        {title}
      </strong>
      {expansionCopy.text(hint ? <p style={{ fontSize: 12, margin: "0 auto 8px", maxWidth: 520 }}>{hint}</p> : null)}
      {expansionCopy.text(cta ? <div style={{ marginTop: 8 }}>{cta}</div> : null)}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 5. Inline ErrorBoundary — catches render-time throws inside a page
//
// Even though apps/web/app/(app)/evidence-lifecycle/error.tsx now catches
// segment-level errors, an INLINE boundary inside each page Shell prevents
// a single broken sub-section from blanking the whole section. Both layers
// matter: error.tsx is the last-resort fallback; this boundary keeps the
// surrounding page chrome (header, nav, refresh button) interactive.
// ---------------------------------------------------------------------------

interface LifecycleBoundaryProps {
  /** Short label used in the fallback. */
  label: string;
  children: ReactNode;
  /** Optional retry callback — when supplied, the fallback shows a retry button. */
  onRetry?: () => void;
}

interface LifecycleBoundaryState {
  error: Error | null;
}

export class LifecycleSectionBoundary extends Component<
  LifecycleBoundaryProps,
  LifecycleBoundaryState
> {
  constructor(props: LifecycleBoundaryProps) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error): LifecycleBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // eslint-disable-next-line no-console
    console.error(
      `[LifecycleSectionBoundary] ${this.props.label} threw`,
      error,
      info.componentStack,
    );
  }

  override render() {
    if (this.state.error) {
      return (
        <div
          data-lifecycle-inline-error={this.props.label}
          style={{
            padding: 12,
            background: "#fef2f2",
            border: "1px solid #fecaca",
            color: "#7f1d1d",
            borderRadius: 10,
            fontSize: 13,
            marginBottom: 12,
          }}
        >
          <strong>{this.props.label}<OwnedPresentationLabel text=" could not render." /></strong>
          <div style={{ fontSize: 12, marginTop: 4 }}>
            <OwnedPresentationLabel text="The surrounding page is still usable. You can" />{" "}
            {this.props.onRetry ? (
              <button
                type="button"
                onClick={() => {
                  this.setState({ error: null });
                  this.props.onRetry?.();
                }}
                style={{
                  background: "transparent",
                  border: "none",
                  padding: 0,
                  color: "#7f1d1d",
                  textDecoration: "underline",
                  cursor: "pointer",
                  fontSize: 12,
                  fontWeight: 600,
                }}
              >
                <OwnedPresentationLabel text="retry this section" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => this.setState({ error: null })}
                style={{
                  background: "transparent",
                  border: "none",
                  padding: 0,
                  color: "#7f1d1d",
                  textDecoration: "underline",
                  cursor: "pointer",
                  fontSize: 12,
                  fontWeight: 600,
                }}
              >
                <OwnedPresentationLabel text="dismiss this banner" />
              </button>
            )}
            .
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

// ---------------------------------------------------------------------------
// 6. useLifecycleFetch — small typed hook that NEVER throws to the renderer
//
// Centralises:
//   - loading state
//   - busy flag
//   - denial banner state (via resolveLifecycleError)
//   - last-load timestamp (for "Loaded N seconds ago" affordance)
//   - manual refresh callback
// ---------------------------------------------------------------------------

export interface LifecycleFetchState<T> {
  data: T | null;
  loading: boolean;
  busy: boolean;
  denial: LifecycleDenial | null;
  loadedAtMs: number | null;
  refresh: () => Promise<void>;
}

export function useLifecycleFetch<T>(
  loader: () => Promise<T>,
  deps: ReadonlyArray<unknown> = [],
): LifecycleFetchState<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [denial, setDenial] = useState<LifecycleDenial | null>(null);
  const [loadedAtMs, setLoadedAtMs] = useState<number | null>(null);
  const mountedRef = useRef(true);
  // PHASE 7 §10 — the active tenant. When it changes, this lifecycle data
  // is from the PRIOR workspace and must be dropped + re-fetched, never
  // shown under the new context.
  const { activeWorkspaceId } = usePlatformContext();
  const prevWorkspaceRef = useRef<string | null>(activeWorkspaceId);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    setBusy(true);
    setDenial(null);
    try {
      const next = await loader();
      if (!mountedRef.current) return;
      setData(next);
      setLoadedAtMs(Date.now());
    } catch (err) {
      if (!mountedRef.current) return;
      const mapped = resolveLifecycleError(err);
      if (mapped) setDenial(mapped);
      // Do NOT clear `data` on error — keep the last successful render so
      // the page is informative instead of blank.
    } finally {
      if (mountedRef.current) {
        setBusy(false);
        setLoading(false);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useEffect(() => {
    // §10.G — on a workspace switch, discard the prior tenant's data and
    // show a fresh load state before the re-fetch resolves.
    if (prevWorkspaceRef.current !== activeWorkspaceId) {
      prevWorkspaceRef.current = activeWorkspaceId;
      setData(null);
      setLoading(true);
    }
    void refresh();
  }, [refresh, activeWorkspaceId]);

  return { data, loading, busy, denial, loadedAtMs, refresh };
}

// ---------------------------------------------------------------------------
// 7. Page header — shared chrome
// ---------------------------------------------------------------------------

export function LifecyclePageHeader({
  title,
  subtitle,
  back = true,
  children,
}: {
  title: string;
  subtitle?: string;
  /** When true, shows "← Back to Evidence Lifecycle". */
  back?: boolean;
  /** Optional right-aligned action slot. */
  children?: ReactNode;
}) {
  const expansionCopy = useExpansionCopy();
  return (
    <header data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} style={{ marginBottom: 14 }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          gap: 12,
          flexWrap: "wrap",
        }}
      >
        <div>
          <h1 style={{ fontSize: 22, marginTop: 0, marginBottom: 4 }}>{title}</h1>
          {expansionCopy.text(subtitle ? (
            <p style={{ color: "#475569", fontSize: 13, margin: 0 }}>{subtitle}</p>
          ) : null)}
          {expansionCopy.text(back ? (
            <p style={{ marginTop: 8, marginBottom: 0 }}>
              <a data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                href="/evidence-lifecycle"
                style={{
                  fontSize: 12,
                  color: "#4338ca",
                  fontWeight: 600,
                  textDecoration: "none",
                }}
              >{expansionCopy.text("← Back to Lifecycle Operations")}</a>
            </p>
          ) : null)}
        </div>
        {expansionCopy.text(children ? <div>{children}</div> : null)}
      </div>
    </header>
  );
}

// ---------------------------------------------------------------------------
// 8. Refresh button
// ---------------------------------------------------------------------------

export function RefreshButton({
  busy,
  onClick,
  label = "Refresh",
}: {
  busy: boolean;
  onClick: () => void;
  label?: string;
}) {
  const expansionCopy = useExpansionCopy();
  return (
    <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      type="button"
      data-lifecycle-refresh
      disabled={busy}
      onClick={onClick}
      style={{
        padding: "6px 12px",
        border: "1px solid #0f172a",
        background: busy ? "#475569" : "#0f172a",
        color: "#fafafa",
        fontWeight: 600,
        fontSize: 12,
        borderRadius: 8,
        cursor: busy ? "not-allowed" : "pointer",
      }}
    >
      {expansionCopy.text(busy ? "Loading…" : label)}
    </button>
  );
}
