import { NextResponse, type NextRequest } from "next/server";

import { resolveRunbookSlug } from "./lib/runbooks/slugs.generated";
import { resolveRunbookAccessForRequest } from "./lib/runbooks/request-authorization";
import { runbookDenialHtml } from "./lib/runbooks/denial-page";

/** `/admin/platform/runbooks/<slug>` — the detail route, not the index. */
const RUNBOOK_DETAIL_PATH = /^\/admin\/platform\/runbooks\/([^/]+)\/?$/;

import { findSurfaceTierRule } from "./lib/surface/tiers";
import { REQUEST_PATHNAME_HEADER } from "./lib/request-pathname-header";
import { isLocalOrPreviewHost } from "./lib/security/request-host";
import { resolveApprovedTileTemplate } from "@proovra/shared/tile-endpoint-policy";
import {
  AWS_S3_EVIDENCE_FRAME_SOURCES,
  REPORTING_ENDPOINTS_HEADER,
  buildReportOnlyCsp,
  readReportOnlyInputs,
} from "./lib/security/csp-report-only";

const APP_BASE = process.env.NEXT_PUBLIC_APP_BASE;
const WEB_BASE = process.env.NEXT_PUBLIC_WEB_BASE;
const API_BASE = process.env.NEXT_PUBLIC_API_BASE ?? "https://api.proovra.com";

/** Read once at module load, like the enforced policy's inputs. */
const REPORT_ONLY_INPUTS = readReportOnlyInputs(API_BASE);

/**
 * Phase IA-surface-tier — direct-URL gate.
 *
 * Server-side backstop for the product surface tier model. Hidden
 * surfaces (ENTERPRISE / INTERNAL / plan-gated) must not be reachable
 * by typing the URL directly. The client-side `SurfaceGate` is the
 * primary enforcement point because it has the full PlatformContext;
 * this middleware applies a coarse path-only gate so even an
 * unauthenticated bot can't fetch a hidden page's HTML shell.
 *
 * The middleware does NOT have plan/role info (the auth happens in a
 * downstream layout). It applies the gate ONLY when the rule's
 * `directAccessPolicy` is `notFound` AND no auth cookie exists. The
 * authenticated case is handled by `SurfaceGate` at the page layer,
 * which has the full context to decide tier eligibility.
 *
 * For redirect/forbidden policies we let the request through so the
 * page-level gate can render the proper upgrade / 403 affordance.
 */
function applySurfaceTierGate(
  req: NextRequest,
  pathname: string,
): NextResponse | null {
  const rule = findSurfaceTierRule(pathname);
  if (!rule) return null;
  // CORE / allow → fall through.
  if (rule.directAccessPolicy === "allow") return null;
  // INTERNAL surfaces (e.g. /tools, /operations/*) are flagged notFound.
  //
  // Phase R2 — the gate now fires ONLY for UNAUTHENTICATED requests (no
  // `proovra_session` cookie), matching this module's documented intent
  // (see the function header: "ONLY when ... no auth cookie exists").
  //
  // Previously this rewrote to /not-found UNCONDITIONALLY, which also
  // 404'd authenticated PLATFORM_ADMINs hitting the admin-nav links
  // (`/admin/platform/observability`, `/admin/platform/readiness`, `/tools`) in
  // production — a real functional bug. Authenticated requests now fall
  // through to the page-level `PageRouteGate`, which runs with the full
  // PlatformContext and correctly renders the surface for platform
  // admins while showing the PLATFORM_ADMIN_ONLY denial panel to
  // authenticated non-admins. The `/operations/*` pages were repointed
  // to PLATFORM_ADMIN routeIds in the same phase, so a logged-in
  // non-admin can NOT reach the real page by falling through here.
  //
  // We DO NOT 404 here for ENTERPRISE notFound surfaces — same reason: the
  // page-level gate runs with the full PlatformContext and distinguishes a
  // tenant-admin who SHOULD see the surface from a personal user who should
  // not.
  if (rule.tier === "INTERNAL" && rule.directAccessPolicy === "notFound") {
    const hasSession = Boolean(req.cookies.get("proovra_session")?.value);
    if (!hasSession) {
      const target = req.nextUrl.clone();
      target.pathname = "/not-found";
      return NextResponse.rewrite(target);
    }
  }
  return null;
}

// Cloudflare R2 wildcard (as host allowance)
const R2_HOST = "https://*.r2.cloudflarestorage.com";

/**
 * PHASE 13 (NEW-075) — THE OBJECT-STORE ORIGIN IS A CSP INPUT, NOT AN ACCIDENT.
 *
 * Resumable capture uploads PUT part bytes DIRECTLY from the browser to the
 * object store (`lib/uploads/multipart-uploader.ts` → plain `fetch` against a
 * presigned URL, deliberately not through `apiFetch`). That is a `connect-src`
 * destination, and it was never named: production reached the store only because
 * the blanket `https:` token happens to cover `https://*.r2.cloudflarestorage.com`.
 *
 * The cost of leaving it unnamed showed up the moment the store was not HTTPS.
 * Against the disposable MinIO (`http://127.0.0.1:59000`) the production CSP —
 * `'self' https: wss: <API_BASE> <R2_HOST>` — blocked every part PUT BEFORE the
 * browser opened a socket. There was no request to diagnose, no status code and
 * no ETag; the uploader took its `etag_missing` path and no part was ever
 * reported, so a multipart upload could reach UPLOADING and then never record a
 * single part. Thirteen presigns, zero PUTs.
 *
 * Naming the origin is a NARROWING, not a relaxation: `https:` is untouched, no
 * `http:` token is introduced in production, and an operator whose store is on a
 * non-default origin now declares it instead of relying on a wildcard scheme. It
 * also makes the requirement enforceable — a deployment whose object store is
 * unreachable from the browser now fails on a stated input rather than on a
 * silent upload stall.
 */
const STORAGE_ORIGIN = (process.env.NEXT_PUBLIC_STORAGE_ORIGIN ?? "").trim();

/**
 * The recorded-location map draws tiles ONLY from the deployment's approved
 * endpoint (AUD-025, the shared policy — never a public provider). Its origin
 * is named in img-src so an internal HTTP tile server works too; with no
 * approved endpoint nothing is added.
 */
const TILE_ORIGIN = (() => {
  const t = resolveApprovedTileTemplate(process.env.NEXT_PUBLIC_CAPTURE_LOCATION_TILE_URL).template;
  if (!t) return "";
  try {
    return new URL(t.replace(/{[xyzs]}/g, "0")).origin;
  } catch {
    return "";
  }
})();

function buildCsp(nonce: string, isProd: boolean, relaxed: boolean, allowEval: boolean) {
  // ✅ في production: ممنوع relaxed وممنوع eval نهائياً
  const effectiveRelaxed = isProd ? false : relaxed;
  const effectiveAllowEval = isProd ? false : allowEval;

  const base: string[] = [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",

    // ✅ لا تسمح لأي موقع يضمّن موقعك داخل iframe
    // (متوافق مع X-Frame-Options: DENY)
    "frame-ancestors 'none'",

    /**
     * images/fonts/media
     *
     * PHASE 13 (NEW-081) — THE API ORIGIN SERVES IMAGE AND MEDIA BYTES, so it
     * belongs here, exactly as NEW-075 named the object store in `connect-src`.
     *
     * Derived previews are authenticated bytes streamed by the API itself, not by
     * storage: `GET /v1/evidence/:id/derived-assets/:assetId/bytes` is rendered
     * straight into an `<img src>` by `MediaIntelligencePanel`. That origin was
     * never named — production reached it only because the blanket `https:` token
     * happens to cover an HTTPS API host.
     *
     * The cost of leaving it unnamed appeared the moment the API was not HTTPS.
     * Against the local API (`http://127.0.0.1:8091`) the browser refused the
     * image, the panel's `onError` marked it `failed`, and the surface rendered
     * "Image preview unavailable" — a broken-asset UI state for an asset that was
     * COMPLETED, stored and byte-identical. Indistinguishable, from the DOM, from
     * a genuinely missing derived asset.
     *
     * Naming both origins is a narrowing: `https:` is untouched, no `http:` token
     * is added in production, and a deployment whose API or object store is
     * unreachable to the renderer now fails on a stated input.
     */
    `img-src 'self' data: blob: https: ${API_BASE} ${R2_HOST}${STORAGE_ORIGIN ? ` ${STORAGE_ORIGIN}` : ""}${TILE_ORIGIN ? ` ${TILE_ORIGIN}` : ""}`,
    `media-src 'self' blob: https: ${API_BASE} ${R2_HOST}${STORAGE_ORIGIN ? ` ${STORAGE_ORIGIN}` : ""}`,
    "font-src 'self' data: https:",

    // ✅ اتصالات الشبكة: شدّها في production (لا http/ws)
    // (خلي https/wss + API + R2)
    isProd
      ? `connect-src 'self' https: wss: ${API_BASE} ${R2_HOST}${STORAGE_ORIGIN ? ` ${STORAGE_ORIGIN}` : ""} https://accounts.google.com https://appleid.apple.com https://appleid.cdn-apple.com`
      : `connect-src 'self' https: http: ws: wss: ${API_BASE} ${R2_HOST}${STORAGE_ORIGIN ? ` ${STORAGE_ORIGIN}` : ""} https://accounts.google.com https://appleid.apple.com https://appleid.cdn-apple.com`,

    // OAuth
    // AUD-48 (2026-10-20) — the content preview frames a presigned object URL:
    // the storage origins are named, nothing broader.
    `frame-src 'self' https://accounts.google.com https://appleid.apple.com ${R2_HOST} ${AWS_S3_EVIDENCE_FRAME_SOURCES.join(" ")}${STORAGE_ORIGIN ? ` ${STORAGE_ORIGIN}` : ""}`,
    "form-action 'self' https://appleid.apple.com",

    // styles (نخليه مرن لأن Next غالباً يحتاج inline styles)
    "style-src-attr 'unsafe-inline'",
    "style-src-elem 'self' 'unsafe-inline' https://accounts.google.com https://appleid.cdn-apple.com",
  ];

  if (effectiveRelaxed) {
    // ⚠️ relaxed (dev/preview فقط)
    base.push(
      "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://accounts.google.com https://appleid.cdn-apple.com",
      "style-src 'self' 'unsafe-inline'"
    );
  } else {
    // ✅ strict (مع nonce)
    const scriptParts = [`'nonce-${nonce}'`, "https://accounts.google.com", "https://appleid.cdn-apple.com"];
    if (effectiveAllowEval) scriptParts.push("'unsafe-eval'"); // dev/preview فقط
    base.push(`script-src 'self' ${scriptParts.join(" ")}`, `style-src 'self' 'nonce-${nonce}' 'unsafe-inline'`);
  }

  return base.join("; ");
}

/**
 * ET-PKG-13 — a public Verify URL is a capability to the record: it must never
 * be indexed, followed or archived by a crawler that saw the link.
 */
export function isPublicVerifyCapabilityPath(pathname: string): boolean {
  return pathname.startsWith("/verify/");
}

/**
 * PRO-PW-06 — EVERY page whose URL carries a capability (a token in the path
 * or the query) is kept out of indexes and archives, not only Verify: share,
 * intake, invitations, the reviewer portal, password reset, email
 * verification and MFA-recovery verification.
 */
const CAPABILITY_PATH_PREFIXES = [
  "/verify/",
  "/share/",
  "/intake/",
  "/invite/",
  "/portal/",
  "/org-invites/",
  "/collaboration-teams/invites/",
] as const;
const CAPABILITY_EXACT_PATHS = new Set([
  "/portal",
  "/reset-password",
  "/auth/verify-email",
  "/auth/mfa-recovery/verify",
]);

export function isCapabilityUrlPath(pathname: string): boolean {
  if (CAPABILITY_EXACT_PATHS.has(pathname.replace(/\/+$/, "") || "/")) return true;
  return CAPABILITY_PATH_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

/**
 * AUD-48 (2026-10-20) — the static security headers are applied in EVERY
 * environment (they were production-only), and on the failure path too. The
 * nonce CSP is enforced in production builds (staging included); `next dev`
 * keeps its relaxed policy on the request only, because dev tooling needs eval.
 */
function applyStaticSecurityHeaders(response: NextResponse, pathname: string) {
  if (isPublicVerifyCapabilityPath(pathname) || isCapabilityUrlPath(pathname)) {
    response.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
  }
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("Referrer-Policy", "same-origin");
  response.headers.set("Permissions-Policy", "geolocation=(self)");
  if (process.env.NODE_ENV === "production") {
    response.headers.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains");
  }
}

/**
 * What the failure path can still enforce without a nonce.
 *
 * PRO-PW-09 — it carries an explicit `script-src 'self'`: with no script
 * directive the `default-src` (https: + 'unsafe-inline') governed scripts, so
 * the one path meant to "never fail OPEN" allowed inline scripts and scripts
 * from any https origin. Same-origin bundles still load; inline and foreign
 * scripts do not.
 *
 * PRO-PW-09 (closure, decision J) — and no directive is wider than the
 * enforced policy's: the old `default-src 'self' https: data: blob:
 * 'unsafe-inline'` let every fetch-type directive without its own entry
 * (connect, frame, media, worker, manifest) reach any https origin, which the
 * normal path never allows for frames. Without a nonce the page cannot hydrate
 * anyway, so the failure path keeps only same-origin resources, inline style,
 * and data:/blob: images and data: fonts.
 */
export const FAIL_SAFE_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'self'",
].join("; ");

/** The request's two policies: the enforced one and the observed named-origin one. */
type RequestPolicies = { enforced: string; reportOnly: string };

function applySecurityHeaders(response: NextResponse, policies: RequestPolicies, pathname: string) {
  applyStaticSecurityHeaders(response, pathname);
  // The policy is BUILT ONCE per request and passed in, so the header the
  // browser enforces and the header the render read are the same string with
  // the same nonce. Building it twice was safe only by coincidence.
  if (process.env.NODE_ENV === "production") {
    response.headers.set("Content-Security-Policy", policies.enforced);
    // PRO-PW-09 — the named-origin policy, observed before it is enforced
    // (docs/operations/csp-report-only.md). It never replaces the header above.
    response.headers.set("Content-Security-Policy-Report-Only", policies.reportOnly);
    response.headers.set("Reporting-Endpoints", REPORTING_ENDPOINTS_HEADER);
  }


  // ✅ لا ترسل nonce كـ response header (غير ضروري)
  // response.headers.set("x-nonce", nonce);
}

/**
 * PHASE 12 — POINT 7 (final pass): the CSP must reach the RENDER, not only the
 * browser.
 *
 * Next.js takes the nonce for its own inline RSC/bootstrap scripts from the
 * `Content-Security-Policy` header on the REQUEST — `x-nonce` is a convention
 * for application code, and Next does not read it. With the policy set only on
 * the response, Next emitted its scripts with no nonce while the browser was
 * told to require one, so `script-src 'self' 'nonce-…'` blocked every inline
 * script and nothing hydrated.
 *
 * This is one half of the fix. The other half is that a page rendered at BUILD
 * time cannot carry a per-request nonce at all — see the `dynamic` export in
 * `app/layout.tsx`.
 */
function nextWithNonce(req: NextRequest, nonce: string, csp: string) {
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-nonce", nonce);
  // PRO-PW-10 — the root layout renders <html lang dir> for this path.
  requestHeaders.set(REQUEST_PATHNAME_HEADER, req.nextUrl.pathname);
  requestHeaders.set("Content-Security-Policy", csp);
  return NextResponse.next({ request: { headers: requestHeaders } });
}

/** A rewrite that, like nextWithNonce, hands the render the nonce and policy. */
function rewriteWithNonce(req: NextRequest, target: URL, nonce: string, csp: string) {
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set(REQUEST_PATHNAME_HEADER, req.nextUrl.pathname);
  requestHeaders.set("Content-Security-Policy", csp);
  return NextResponse.rewrite(target, { request: { headers: requestHeaders } });
}

function normalizeBaseUrl(base: string | undefined) {
  if (!base) return null;
  try {
    return new URL(base).toString();
  } catch {
    try {
      return new URL(`https://${base}`).toString();
    } catch {
      return null;
    }
  }
}

function getHost(baseUrl: string | null) {
  if (!baseUrl) return null;
  try {
    return new URL(baseUrl).host;
  } catch {
    return null;
  }
}

export async function middleware(req: NextRequest) {
  try {
    const isProd = process.env.NODE_ENV === "production";

    // ✅ حتى لو حدا فعّل flags بالغلط في prod، ما رح يؤثر (شف buildCsp)
    const relaxed = process.env.CSP_RELAXED === "true";
    const allowEval = process.env.CSP_ALLOW_EVAL === "true";

    const nonce = btoa(crypto.randomUUID());
    // ONE policy per request, built once and used for BOTH the request context
    // (so the render can read the nonce) and the response header (so the
    // browser enforces it). Two builds could drift; one cannot.
    const csp = buildCsp(nonce, isProd, relaxed, allowEval);
    const policies: RequestPolicies = { enforced: csp, reportOnly: buildReportOnlyCsp(nonce, REPORT_ONLY_INPUTS) };

    const host = req.headers.get("host");
    const pathname = req.nextUrl.pathname;

    // ── The runbook boundary: real statuses, before anything renders ────────
    //
    // Three separate defects were being answered in one place, and they have
    // to be answered HERE because middleware runs before routing and is the
    // last point at which the status line is still ours to set.
    //
    // 1. STATUS. The page authorizes per request, but a dynamic page under the
    //    (app) layout has already streamed by the time it decides, so the best
    //    it could do was render an empty shell with HTTP 200. A monitor, a
    //    link checker and a CDN all read that as success. Anonymous now gets
    //    401 and an authenticated caller without the capability gets 403 — for
    //    the HTML, the RSC payload and the prefetch alike, because this runs
    //    before any of them are produced.
    //
    // 2. ALIASES. `hasRunbook()` accepts an alias, so surfaces rendered a
    //    Runbook button and built its href from the RAW slug, while the route
    //    only ever knew canonical names. Every one of those buttons was a 404
    //    mid-incident. `resolveRunbookSlug()` existed for exactly this and was
    //    called from no production file. An alias is now rewritten to its
    //    canonical path, so old links and bookmarks resolve too.
    //
    // 3. UNKNOWN SLUGS stay a genuine 404 — the property the page's own header
    //    documented and the reason it used `dynamicParams = false`.
    //
    // The capability is resolved from the SAME authority every other surface
    // reads, and every non-grant path fails closed: a content boundary that
    // opens when its authority is unreachable is not a boundary.
    const runbookSlug = RUNBOOK_DETAIL_PATH.exec(pathname)?.[1];
    if (runbookSlug !== undefined) {
      // PRO-PW-09 — a malformed %-escape is an unknown slug (404), not an
      // exception that drops the request onto the middleware failure path.
      let decodedSlug: string | null;
      try {
        decodedSlug = decodeURIComponent(runbookSlug);
      } catch {
        decodedSlug = null;
      }
      const canonical = decodedSlug === null ? null : resolveRunbookSlug(decodedSlug);
      // PRO-PW-09 (closure) — these early answers left the middleware with NO
      // security headers at all: the malformed-slug not-found rewrite, the
      // denial page and the alias rewrite went out without a CSP. Each now
      // carries the same enforced policy (and nonce, for a rewritten render)
      // as every other response.
      if (canonical === null) {
        const target = req.nextUrl.clone();
        target.pathname = "/not-found";
        const res = rewriteWithNonce(req, target, nonce, csp);
        applySecurityHeaders(res, policies, pathname);
        return res;
      }

      const access = await resolveRunbookAccessForRequest(req);
      if (access !== "AUTHORIZED") {
        // Deny with a status, and with a body that carries no runbook text —
        // not the runbook's title, not its summary, not its slug.
        // The body is a complete accessible page (one <main>, a heading, the
        // way forward) because the app shell never renders for this response.
        const res = new NextResponse(runbookDenialHtml(access, pathname), {
          status: access === "UNAUTHENTICATED" ? 401 : 403,
          headers: {
            "content-type": "text/html; charset=utf-8",
            "cache-control": "private, no-store, max-age=0, must-revalidate",
          },
        });
        applySecurityHeaders(res, policies, pathname);
        return res;
      }

      if (canonical !== runbookSlug) {
        const target = req.nextUrl.clone();
        target.pathname = `/admin/platform/runbooks/${canonical}`;
        const res = rewriteWithNonce(req, target, nonce, csp);
        applySecurityHeaders(res, policies, pathname);
        return res;
      }
    }

    // ✅ لا تسجّل CSP logs في production
    // إذا بدكها فقط في dev:
    // if (!isProd) console.info(`[csp] ...`);

    // dev / vercel preview: no host switching
    if (!host || isLocalOrPreviewHost(host)) {
      const res = nextWithNonce(req, nonce, csp);
      applySecurityHeaders(res, policies, pathname);
      return res;
    }

    const appBaseUrl = normalizeBaseUrl(APP_BASE);
    const webBaseUrl = normalizeBaseUrl(WEB_BASE);

    if (!appBaseUrl && !webBaseUrl) {
      const res = nextWithNonce(req, nonce, csp);
      applySecurityHeaders(res, policies, pathname);
      return res;
    }

    const appHost = getHost(appBaseUrl);
    const webHost = getHost(webBaseUrl);

    // B2A-F-15 (Free-user audit 0ea0) — exact host, or a true subdomain of it:
    // a bare `endsWith` also matched "evil-app.example.com" for "app.example.com".
    const hostMatches = (configured: string) => host === configured || host.endsWith(`.${configured}`);
    const isAppHost = appHost ? hostMatches(appHost) : false;
    const isWebHost = webHost ? hostMatches(webHost) : false;

    const isLegalPath = pathname === "/privacy" || pathname === "/terms" || pathname.startsWith("/legal/");

    if (isLegalPath) {
      if (isAppHost) {
        // App host serves legal documents through the ONE canonical
        // authenticated reader (/settings/legal/[slug]) so the App Shell
        // and session context stay mounted. Permanent redirect — not a
        // rewrite — so the canonical internal URL is what users see and
        // bookmark. (The legacy /app-legal/* renderer is deleted; its
        // compatibility redirect lives in next.config.js.)
        let internalSlug: string | null = null;

        if (pathname === "/privacy") internalSlug = "privacy";
        else if (pathname === "/terms") internalSlug = "terms";
        else if (pathname.startsWith("/legal/")) {
          internalSlug = pathname.slice("/legal/".length);
        }

        if (internalSlug) {
          const target = req.nextUrl.clone();
          target.pathname = `/settings/legal/${internalSlug}`;
          const res = NextResponse.redirect(target, 308);
          applySecurityHeaders(res, policies, pathname);
          return res;
        }
      }

      const res = nextWithNonce(req, nonce, csp);
      applySecurityHeaders(res, policies, pathname);
      return res;
    }

    // app root -> /home
    if (isAppHost && pathname === "/") {
      const target = new URL(req.url);
      target.pathname = "/home";
      const res = NextResponse.redirect(target);
      applySecurityHeaders(res, policies, pathname);
      return res;
    }

    // app login/register -> web login/register
    if (isAppHost && (pathname === "/login" || pathname === "/register")) {
      const target = new URL(webBaseUrl ?? "https://www.proovra.com");
      target.pathname = pathname;
      req.nextUrl.searchParams.forEach((v, k) => target.searchParams.set(k, v));
      const res = NextResponse.redirect(target);
      applySecurityHeaders(res, policies, pathname);
      return res;
    }

    // web app-pages -> app host
    // Phase Final-Vocab-Alignment — APP_PREFIXES brought in line with the
    // live `app/(app)/` page tree. Operators hitting any of these on
    // the marketing host get punted to the app host. Order does not
    // matter (we use `some(...)`). Routes intentionally NOT in this
    // list:
    //   * `/auth` — auth callback lives on the app host already
    //   * `/share/[id]`, `/verify/[token]`, `/verify/demo`,
    //     `/intake/[token]`, `/release-notes` —
    //     public surfaces that live on the marketing host
    //   * `/admin`, `/ops`, `/operations`, `/reviewer-ops`,
    //     `/governance`, `/integrations`, `/intelligence`,
    //     `/investigation`, `/security-center`, `/intake-links`,
    //     `/search`, `/communications`, `/collaboration`,
    //     `/notifications`, `/inbox`, `/organizations`,
    //     `/workflows`, `/evidence`, `/evidence-requests`, `/review`,
    //     `/workspaces`, `/tools` — all live under
    //     `app/(app)/` and therefore on the app host.
    //
    // Phase Final-Closure-Remediation — `/identity` was removed from
    // the live route tree (folded into what is now `/security-center/identity`). The legacy
    // URL is now an exact-match redirect in `next.config.js` and is
    // intentionally NOT in this list so any www-host hit to /identity
    // 404s cleanly instead of bouncing through the app host first.
    // `/teams` remains because the legacy URL is still reachable as a
    // redirect (next.config.js → /workspaces) but the canonical
    // `/teams/[id]` admin detail surface still exists on the app host.
    const APP_PREFIXES = [
      "/home",
      "/capture",
      "/cases",
      "/teams",
      "/reports",
      "/billing",
      "/settings",
      "/admin",
      "/ops",
      "/operations",
      "/review",
      "/reviewer-ops",
      "/governance",
      "/integrations",
      "/intelligence",
      "/investigation",
      "/security-center",
      "/intake-links",
      "/search",
      "/communications",
      "/collaboration",
      // PHASE 5 (2026-08-22) — BOTH paths stay listed.
      //
      // `/notifications` is the canonical personal notification centre.
      // `/inbox` is its permanent compatibility path and still has a page on
      // disk, so it is a live (app)-tree prefix and must be recognised here;
      // dropping it would take the compatibility route outside the app shell.
      "/notifications",
      "/inbox",
      "/organizations",
      "/workflows",
      "/evidence",
      "/evidence-requests",
      "/workspaces",
      "/tools",
      // B2A-F-15 — /persona removed: no such route exists (it 308'd to a 404
      // on the app host). /dashboard stays: next.config redirects it.
      "/dashboard",
      // F-21 (Free-user audit) — live (app)-tree prefixes this list missed,
      // so on a split deployment the marketing host served them outside the
      // app host (and its session) instead of bouncing them there.
      // `/collaboration` above matches only `/collaboration/...`, not
      // `/collaboration-teams`. Pinned against the route tree by
      // __tests__/f21-app-prefixes-cover-app-tree.test.ts.
      "/people",
      "/collaboration-teams",
      "/trust-center",
      "/org-invites",
      "/packaging",
      "/exchange",
      "/executive",
      "/budget-center",
      "/audit-transparency",
      "/redaction",
      "/evidence-lifecycle",
      "/governance-platform",
      "/intelligence-quality",
    ];
    const isAppPath = APP_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));

    if (isWebHost && isAppPath && appBaseUrl) {
      const target = new URL(appBaseUrl);
      target.pathname = pathname;
      // PRO-A1-02 / PRO-PW-01 — the query travels with the path, exactly as the
      // /login|/register branch above carries it: the plan hint chosen on
      // /pricing (`/billing?workspace=personal&plan=PRO`), a `next` with its
      // own query, a settings tab, a checkout return. The destination page
      // still sanitises what it reads.
      target.search = req.nextUrl.search;
      const res = NextResponse.redirect(target);
      applySecurityHeaders(res, policies, pathname);
      return res;
    }

    // Phase IA-surface-tier — INTERNAL surface direct-URL gate. Runs
    // ONLY on the app host (the marketing host has already been
    // redirected). Rewrites to the standard not-found page so the
    // /tools / /ops / /operations / /platform surfaces are never
    // visible to a normal user even if they type the URL.
    if (isAppHost) {
      const tierGated = applySurfaceTierGate(req, pathname);
      if (tierGated) {
        applySecurityHeaders(tierGated, policies, pathname);
        return tierGated;
      }
    }

    const res = nextWithNonce(req, nonce, csp);
    applySecurityHeaders(res, policies, pathname);
    return res;
  } catch {
    // AUD-48 (2026-10-20) — never fail OPEN: a middleware error still answers
    // with the static headers (robots on a capability path, framing, sniffing)
    // and a nonce-free policy that keeps framing and plugins out.
    const res = NextResponse.next();
    applyStaticSecurityHeaders(res, req.nextUrl.pathname);
    if (process.env.NODE_ENV === "production") res.headers.set("Content-Security-Policy", FAIL_SAFE_CSP);
    return res;
  }
}

export const config = {
  matcher: ["/((?!_next|favicon.ico).*)"],
};