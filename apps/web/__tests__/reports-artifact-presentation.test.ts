import {caseDisplaySource} from "./case-display-source";
/**
 * REPORTS — the title bug, and the presentation rules that replaced the pills.
 *
 * THE BUG THIS PINS
 * ---------------------------------------------------------------------------
 * Every row on /reports read "Untitled evidence". Two layers each coerced a
 * null title to that literal — the aggregator (`r.title ?? "Untitled
 * evidence"`) and the client's user-scoped fallback mapper — so a record whose
 * name lives in `displayFileName` or `originalFileName`, which is the ordinary
 * shape for a capture or an intake upload, could never show it. The Evidence
 * Library has always resolved those through `getDisplayTitle`; Reports was the
 * one list that did not.
 *
 * The substitution is gone from both layers, the fields the cascade needs
 * travel with the row, and the client resolves the name once at render through
 * the SAME cascade every other list uses.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { getDisplayTitle } from "../app/(app)/evidence/lib/evidence-library-status";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const read = (rel: string) => caseDisplaySource(readFileSync(resolve(ROOT, rel), "utf8"));

/** Strip comments — a prose mention of a retired pattern is not a usage. */
const code = (text: string) =>
  text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/[^\n]*$/gm, "");

const INDEX = read("apps/web/components/reports-experience/ReportsIndex.tsx");
const SHARED_DOWNLOAD_FAILURE = read("packages/shared/src/download-failure.ts");
const TYPES = read("apps/web/components/reports-experience/types.ts");
const CSS = read("apps/web/components/reports-experience/reports.css");
const AGGREGATOR = read(
  "services/api/src/services/reports/reports-aggregator.service.ts",
);
const USER_ROUTE = read("services/api/src/routes/reports.routes.ts");
const EVIDENCE_ROUTE = read("services/api/src/routes/evidence.routes.ts");

// ---------------------------------------------------------------------------
// The title
// ---------------------------------------------------------------------------

test("no layer substitutes the literal 'Untitled evidence' any more", () => {
  for (const [name, body] of [
    ["the aggregator", AGGREGATOR],
    ["the reports client", INDEX],
  ] as const) {
    assert.doesNotMatch(
      body,
      /title:\s*[\w.]+\s*\?\?\s*"Untitled evidence"/,
      `${name} still coerces a null title to the literal fallback`,
    );
  }
});

test("both report sources carry the inputs the title cascade needs", () => {
  // Selecting `title` alone is what made the fallback unavoidable: the name
  // simply was not in the payload.
  for (const [name, body] of [
    ["the aggregator", AGGREGATOR],
    ["the user-scoped route", USER_ROUTE],
  ] as const) {
    for (const field of ["displayFileName", "originalFileName", "mimeType"]) {
      assert.match(
        body,
        new RegExp(`${field}: true`),
        `${name} must select ${field} for the title cascade`,
      );
    }
  }
});

test("the wire type keeps the stored title nullable, not pre-substituted", () => {
  for (const field of ["title", "displayFileName", "originalFileName"]) {
    assert.match(
      TYPES,
      new RegExp("\\n {2}" + field + ": string \\| null;"),
      "the wire type must keep " + field + " nullable, not pre-substituted",
    );
  }
});

test("the row resolves its name through the canonical cascade", () => {
  assert.match(
    INDEX,
    /import \{[^}]*getDisplayTitle[^}]*\} from ".*evidence-library-status"/,
    "Reports must reuse the Evidence Library cascade, not write a second one",
  );
  assert.match(INDEX, /getDisplayTitle\(\{[\s\S]{0,240}displayFileName: row\.displayFileName/);
});

test("BEHAVIOUR: a stored title wins, and distinct records stay distinct", () => {

  const row = (over: Record<string, unknown>) =>
    getDisplayTitle({
      id: "11111111-1111-4111-8111-111111111111",
      title: null,
      displayFileName: null,
      originalFileName: null,
      type: "DOCUMENT",
      mimeType: "application/pdf",
      itemCount: null,
      ...over,
    } as never);

  // A real title is used EXACTLY, never decorated.
  assert.equal(
    row({ title: "Joint Scene Examination by Fire Investigators.jpg" }),
    "Joint Scene Examination by Fire Investigators.jpg",
  );

  // Fallback ONLY where the title is genuinely absent — and the filename is
  // the next real name, not a sentinel.
  assert.equal(
    row({ title: null, displayFileName: "scene-04.jpg" }),
    "scene-04.jpg",
  );
  assert.equal(
    row({ title: null, originalFileName: "IMG_2291.HEIC" }),
    "IMG_2291.HEIC",
  );

  // Distinct records stay distinct — the failure mode was N rows collapsing
  // onto one string.
  const names = [
    row({ title: "Alpha statement" }),
    row({ title: "Bravo statement" }),
    row({ title: null, displayFileName: "charlie.pdf" }),
    row({ title: null, originalFileName: "delta.pdf" }),
  ];
  assert.equal(new Set(names).size, 4, `collapsed: ${names.join(" | ")}`);
  for (const n of names) assert.notEqual(n, "Untitled evidence");
});

// ---------------------------------------------------------------------------
// Presentation
// ---------------------------------------------------------------------------

test("report and package states are TEXT, not capsules", () => {
  // `app-status-badge` is the pill primitive. The two lifecycle states must not
  // wear it; the row had four chips on one line and no hierarchy.
  const rowBlock = INDEX.slice(
    INDEX.indexOf("function ArtifactRowView"),
    INDEX.indexOf("function ArtifactRowActions"),
  );
  assert.doesNotMatch(
    rowBlock,
    /className="app-status-badge"[\s\S]{0,200}data-reports-report-state/,
    "the report state must not render as a badge",
  );
  assert.doesNotMatch(
    rowBlock,
    /className="app-status-badge"[\s\S]{0,200}data-reports-package-state/,
    "the package state must not render as a badge",
  );
  assert.match(rowBlock, /className="rpt-status"/);
  // …and the text style really is background-free.
  assert.match(CSS, /\.rpt-status \{[\s\S]*?background: none;/);
});

test("integrity says the word once", () => {
  // `RECORDED_INTEGRITY_VERIFIED` humanised under a label that already said
  // "Integrity" produced "Integrity Recorded Integrity Verified". 2026-10-16:
  // the column is headed "Original evidence" and the value is the Evidence
  // Library's own label — one authority, never the humanised enum.
  assert.match(INDEX, /getVerificationStatusLabel\(row\.verificationStatus\)/);
  assert.doesNotMatch(INDEX, /humanize\(/);
});

test("the case relationship is canonical blue, and not a badge", () => {
  assert.match(CSS, /\.rpt-row__case \{[\s\S]*?color: var\(--tone-blue\);/);
  assert.doesNotMatch(INDEX, /data-reports-case-link[\s\S]{0,160}#6D28D9/);
});

test("the summary is EXACTLY FOUR metrics, each a filter with one definition and a tone", () => {
  // 2026-10-16 — fifteen cards became six; 2026-10-17 — six became four:
  // All records, In progress, Needs attention, Incomplete, in that order.
  // "Reports ready" / "Packages ready" restated the Ready filter.
  const block = INDEX.slice(INDEX.indexOf("const PRIMARY_METRICS"), INDEX.indexOf("const BREAKDOWN"));
  const fields = (block.match(/field: "[a-zA-Z]+"/g) ?? []).map((f) => f.slice(8, -1));
  assert.deepEqual(fields, [
    "recordsTotal",
    "recordsInProgress",
    "recordsNeedingAttention",
    "recordsIncomplete",
  ]);
  assert.match(INDEX, /<details className="rpt-breakdown" data-reports-breakdown>/);
  for (const f of ["reportsFailed", "reportsUpdateFailed", "packagesMissingForLatestReport", "totalArtifactVersions"]) {
    assert.match(INDEX, new RegExp(`field: "${f}"`), `${f} must stay reachable in the breakdown`);
  }
  // The number wears the card's tone through the canonical metric card.
  assert.match(INDEX, /className="app-metric-card rpt-metric"/);
  assert.match(INDEX, /data-app-metric-tone=\{m\.tone\}/);
  assert.match(INDEX, /aria-describedby=\{defId\}/);
});

test("the header carries the canonical title icon and no Search-reports button", () => {
  assert.match(INDEX, /className="app-title-row"/);
  assert.match(INDEX, /data-reports-title-icon/);
  assert.doesNotMatch(INDEX, /Search reports/);
  assert.doesNotMatch(INDEX, /documentType=REPORT/);
});

test("the duplicated workspace strip is gone", () => {
  assert.doesNotMatch(INDEX, /<WorkspaceContextBanner/);
  // The help surface is real and stays.
  assert.match(INDEX, /<ContextualHelp surface="reports"/);
});

test("a refresh does not tear the page down — that was the typing lag", () => {
  // `setState({ status: "loading" })` on every debounced keystroke unmounted
  // the page (the render returns a skeleton for that status), taking the
  // search input and its focus with it.
  assert.doesNotMatch(
    INDEX,
    /if \(!workspaceId\) return;\s*setState\(\{ status: "loading" \}\);/,
    "an unconditional loading swap remounts the search input mid-word",
  );
  assert.match(
    INDEX,
    /prev\.status === "ready" \? prev : \{ status: "loading" \}/,
    "results already on screen must survive a reload",
  );
});

test("filters keep their canonical chip component and every state", () => {
  // The states live in the shared filter vocabulary (types.ts); the page
  // renders them through the canonical segmented chips and AppListbox.
  const TYPES_SRC = read("apps/web/components/reports-experience/types.ts");
  for (const key of [
    "all",
    "report_ready",
    "report_pending",
    "report_failed",
    "package_ready",
    "package_pending",
    "package_failed",
    "package_blocked",
  ]) {
    assert.match(
      INDEX + TYPES_SRC,
      new RegExp(`"${key}"`),
      `the ${key} filter must still exist`,
    );
  }
  assert.match(INDEX, /cases-filter-chip/);
  // Sort and the advanced dimensions use the app's shared listbox, the search
  // the shared search field — never a page-local imitation.
  assert.match(INDEX, /<AppListbox/);
  assert.match(INDEX, /className="app-search-field rpt-toolbar__search"/);
  assert.doesNotMatch(INDEX, /FilterBar\.Select/);
});

// ---------------------------------------------------------------------------
// Search, filters, and the summary they used to destroy
// ---------------------------------------------------------------------------

test("the user-scoped fallback fires ONLY on the unfiltered view", () => {
  // THE ROOT CAUSE of three symptoms at once. The fallback is a bootstrap
  // probe for a personal workspace whose membership row is missing, but it
  // fired on ANY empty result — including the correct emptiness of a search or
  // a filter. `tryUserScopedReports` sends neither `search` nor `lifecycle`
  // and reports its summary `unavailable`, so a query returned the UNFILTERED
  // list and blanked the summary.
  assert.match(
    INDEX,
    /const unfiltered = !isFiltered\(filters\);/,
  );
  assert.match(
    INDEX,
    /unfiltered &&\s*\n\s*envelope\.sections\.artifacts\.status === "ok" &&\s*\n\s*envelope\.sections\.artifacts\.items\.length === 0/,
    "the empty-result fallback must be gated on the unfiltered view",
  );
});

test("the user-scoped fallback stays in the selected workspace and rows keep their authority", () => {
  // T-146 (stage F) — the same workspace-scoped list, now carrying its own cursor.
  assert.match(INDEX, /`\/v1\/reports\?teamId=\$\{encodeURIComponent\(workspaceId\)\}\$\{cursor \?/);
  assert.match(INDEX, /teamId:\s*row\.teamId \?\? null/);
  assert.match(INDEX, /teamId=\{row\.teamId\}/);
});

test("stored rows with missing objects return an explicit unavailable-artifact contract", () => {
  for (const codeValue of [
    "report_artifact_missing",
    "verification_package_artifact_missing",
  ]) {
    // AUD-011 — every download route answers through ONE guard, which sends
    // its missingCode with 410 only for a version proven gone.
    assert.match(EVIDENCE_ROUTE, new RegExp(`missingCode: "${codeValue}"`));
    // RGA-04 — the Reports index reads these through the ONE shared
    // download-failure authority instead of a private switch.
    assert.match(SHARED_DOWNLOAD_FAILURE, new RegExp(codeValue));
  }
  assert.match(EVIDENCE_ROUTE, /return reply\.code\(410\)\.send\(\{\s*code: input\.missingCode,/);
  // A store that did not answer, or refused us, is never "missing".
  assert.match(EVIDENCE_ROUTE, /code: "STORAGE_UNAVAILABLE"/);
  assert.match(EVIDENCE_ROUTE, /code: "STORAGE_ACCESS_FAILED"/);
  assert.ok(INDEX.includes('describeArtifactDownloadFailure("report", err)'));
  assert.ok(INDEX.includes('describeArtifactDownloadFailure("verificationPackage", err)'));
});

test("a historical package is disclosed without making the latest report package-ready", () => {
  // 2026-09-29: the older package says it certifies an EARLIER report, so it
  // is never read as proof for the latest one.
  assert.match(INDEX, /row\.outputs\?\.verificationPackage\.latestAvailableVersion/);
  assert.match(INDEX, /copy\.list\.olderPackage/);
  const COPY = read("packages/shared/src/reports-copy.ts");
  assert.match(COPY, /olderPackage: "Older package v\{n\} certifies an earlier report, not the latest one\."/);
});

test("the summary is fetched independently of the list", () => {
  // Stronger than merging it out of the list response: the counters have their
  // OWN request and their OWN state, so a list query cannot blank them and a
  // list refresh cannot delay them. Workspace aggregations that no filter,
  // search or page can change are no longer recomputed per keystroke — which
  // is what made changing a filter feel like a page load.
  assert.match(INDEX, /const loadSummary = useCallback/);
  assert.match(INDEX, /const \[summarySection, setSummarySection\] = useState</);
  assert.match(INDEX, /const summaryData = summarySection\.status === "ok" \? summarySection\.data : null;/);
  // …and the LIST asks the server to skip them.
  assert.match(INDEX, /summary: "0",/);
});

test("search and every filter dimension reach the server, and compose", () => {
  // One request carries all of them — status, report/package/entitlement
  // lifecycle, sort and search — so no dimension overwrites another.
  assert.match(INDEX, /lifecycle: query\.lifecycle,/);
  assert.match(INDEX, /params\.set\("status", query\.status\)/);
  assert.match(INDEX, /params\.set\("sort", query\.sort\)/);
  assert.match(INDEX, /params\.set\("search", query\.search\)/);
  assert.match(INDEX, /const apiQuery = apiQueryFor\(filters, caps\);/);
});

test("SERVER: search matches every field the title cascade displays", () => {
  // Matching `title` alone meant a user could read a name on screen — resolved
  // from `displayFileName` — type it, and get nothing back.
  const block = AGGREGATOR.slice(
    AGGREGATOR.indexOf("if (input.search"),
    AGGREGATOR.indexOf("// Cursor —"),
  );
  for (const field of ["title", "displayFileName", "originalFileName"]) {
    assert.match(
      block,
      new RegExp("[{] " + field + ": like [}]"),
      `search must cover ${field}`,
    );
  }
  assert.match(block, /whereBase\.OR = \[/);
});

test("SERVER: every lifecycle filter is a DATABASE predicate", () => {
  // THIS USED TO READ THE WRONG FUNCTION.
  //
  // It asserted against `filterByLifecycle`, which ran AFTER pagination over
  // the 25 rows the page had already fetched — so "Report pending" searched 25
  // of 278 records and called the result the answer. That function was
  // replaced by `lifecycleWhere`, a predicate the DATABASE applies, and the
  // dead one was left behind. The test kept passing against code no caller
  // reached, which is the same as not testing the filter at all.
  //
  // It now reads the live authority. Every branch below is checked against the
  // relation or JSON test the query actually sends.
  const block = AGGREGATOR.slice(AGGREGATOR.indexOf("function lifecycleWhere"));
  const cases: Array<[string, string]> = [
    ["report_ready", "{ id: { in: (await classified()).reportReady } }"],
    /*
     * COMMERCIAL + OUTPUT LIFECYCLE CLOSURE (2026-09-08) — `report_pending` is
     * no longer "no report row".
     *
     * Absence is not pendingness. On a plan that excludes reports nothing is
     * ever enqueued, so `{ reports: { none: {} } }` alone selected every
     * finalized record on such a workspace and called it pending — the same
     * defect the row-level derivation had. The filter now ALSO requires a
     * durable generation request in a live state, so the population it selects
     * is the one the word describes.
     *
     * The request arm is an id set rather than a relation test because
     * `ReportGenerationRequest` carries `evidence_id` as a plain column with no
     * Prisma relation from `Evidence`, and a read filter is not a reason to add
     * a foreign key.
     */
    /*
     * REPORTS TILE ⇔ FILTER PARITY (2026-09-25) — the id set is no longer a
     * platform-wide scan of the newest 5,000 request rows in a state (any
     * workspace's, any request rather than the record's latest). It is the
     * workspace-scoped classification the summary tiles read too, so a tile
     * and its filter cannot disagree. Proven against PostgreSQL by
     * services/api/test/reports-summary-filter-parity.integration.test.ts.
     */
    ["report_pending", "{ id: { in: (await classified()).reportPending } }"],
    ["package_ready", "{ id: { in: (await classified()).packageReady } }"],
    ["package_pending", "{ id: { in: (await classified()).packagePending } }"],
    ["package_failed", "{ id: { in: (await classified()).packageFailed } }"],
  ];
  for (const [key, predicate] of cases) {
    assert.match(block, new RegExp(`case "${key}":`), `${key} has no branch`);
    assert.ok(block.includes(predicate), `${key} must filter on ${predicate}`);
  }

  // `report_failed` is REACHABLE now. It was `{ id: { in: [] } }` — a branch
  // that matched nothing, beside a page control gated on the state it could
  // never produce.
  const failed = block.slice(
    block.indexOf('case "report_failed":'),
    block.indexOf('case "package_ready":'),
  );
  assert.ok(
    failed.includes("(await classified()).reportFailed"),
    "report_failed must select the classified failure states",
  );
  // …and the classification is the LATEST request's projected state, through
  // the same shared derivation the rows use.
  const classifier = AGGREGATOR.slice(
    AGGREGATOR.indexOf("export async function classifyWorkspaceOutputs"),
    AGGREGATOR.indexOf("function lifecycleWhere"),
  );
  assert.ok(classifier.includes('distinct: ["evidenceId"]'), "latest request per record");
  assert.ok(classifier.includes("projectReportRequestState"));
  assert.ok(classifier.includes("deriveEvidenceOutputState"));
  assert.ok(
    classifier.includes(
      'reportState === "RETRYABLE_FAILURE" || reportState === "TERMINAL_FAILURE"',
    ),
    "failed = retryable or terminal failure",
  );
  assert.ok(
    !AGGREGATOR.includes("LIFECYCLE_REQUEST_ID_SCAN") && !AGGREGATOR.includes("take: 500"),
    "no platform-wide request scan and no sampled count",
  );
  assert.ok(
    !failed.includes("id: { in: [] }"),
    "report_failed must no longer be a branch that matches nothing",
  );

  // The two that share a relation test and are separated by the JSON column.
  // Asserted as a PAIR, because the whole risk is that they collapse into each
  // other: a blocked package and a pending one both have no package row.
  const pending = block.slice(
    block.indexOf('case "package_pending":'),
    block.indexOf('case "package_blocked":'),
  );
  const blocked = block.slice(block.indexOf('case "package_blocked":'));
  assert.ok(
    pending.includes("packagePending") &&
      classifier.includes('packageState === "QUEUED" || packageState === "GENERATING"') &&
      classifier.includes("packageBlocked ? \"BLOCKED\" : rawPackageGeneration"),
    "package_pending must EXCLUDE the blocked ones",
  );
  assert.ok(
    blocked.includes("(await classified()).packageBlocked") &&
      classifier.includes('packageState === "BLOCKED"'),
    "package_blocked must select the canonical blocked state",
  );

  // `all` widens to no predicate rather than filtering to nothing…
  assert.match(block, /case "all":\s*\n\s*return null;/);
  /*
   * …and NO branch may widen to everything by returning null.
   *
   * COMMERCIAL + OUTPUT LIFECYCLE CLOSURE (2026-09-08). This used to pin
   * `report_failed` to `{ id: { in: [] } }` — match nothing — on the stated
   * ground that "no persisted failure state exists inside this population".
   * That was true of the DERIVATION and false of the database: the durable
   * `ReportGenerationRequest` has carried FAILED_RETRYABLE and FAILED_TERMINAL
   * since Point 5, and nothing outside the worker read them. The page's own
   * Retry control was gated on this state, so it had never rendered.
   *
   * The property that mattered survives and is what is asserted now: `all` is
   * the ONLY branch that may return null. Every other branch narrows.
   */
  const nullReturns = block.match(/case "[a-z_]+":\s*\n?\s*return null;/g) ?? [];
  assert.equal(
    nullReturns.length,
    1,
    "only `all` may widen to no predicate; every other lifecycle branch must narrow",
  );
  assert.ok(nullReturns[0].includes('case "all":'));
});

test("there is exactly ONE clear control on the search field", () => {
  // `type="search"` makes WebKit draw its own cancel button beside the
  // component's canonical one, in the same corner.
  const GLOBALS = read("apps/web/app/globals.css");
  assert.match(GLOBALS, /\.ui-filterbar__input::-webkit-search-cancel-button/);
  assert.match(GLOBALS, /appearance: none;/);
  // …and the component's own control is the one that stays.
  const FILTERBAR = read("apps/web/components/ui/FilterBar.tsx");
  assert.match(FILTERBAR, /aria-label="Clear search"/);
});

// ---------------------------------------------------------------------------
// Case name, buttons, card typography
// ---------------------------------------------------------------------------

test("the row shows the case NAME, sourced in the same query", () => {
  // A truncated uuid is not something a person recognises. The name travels on
  // the existing `caseLinks` select — no second request, no N+1.
  assert.match(AGGREGATOR, /case: \{ select: \{ name: true \} \}/);
  assert.match(AGGREGATOR, /caseTitle: r\.caseLinks\[0\]\?\.case\?\.name\?\.trim\(\) \|\| null,/);
  assert.match(TYPES, /\n {2}caseTitle: string \| null;/);
  // The short id survives only as the fallback for a case with no name.
  assert.match(INDEX, /\{row\.caseTitle \?\? `#\$\{row\.caseId\.slice\(0, 6\)\}`\}/);
  assert.doesNotMatch(INDEX, /Case #\{row\.caseId\.slice/);
});

test("Download report PDF is canonical purple, not the legacy coral CTA", () => {
  assert.match(INDEX, /className="app-primary-action rpt-row__action"/);
  // `Button variant="primary"` is the login/marketing CTA — a coral-to-pink
  // gradient. The Reports row must not borrow it.
  // Comments stripped: this file EXPLAINS which variant was retired, and a
  // guard that tripped on its own rationale would be deleted by the next
  // person who read it.
  const actions = code(INDEX.slice(INDEX.indexOf("function ArtifactRowActions")));
  assert.doesNotMatch(actions, /variant="primary"/);
});

test("the legacy coral CTA token still exists for its real consumers", () => {
  // The goal was to stop USING it here, not to delete a token other surfaces
  // legitimately own.
  const BUTTON = read("apps/web/components/ui/Button.tsx");
  assert.match(BUTTON, /--btn-primary-bg/);
});

test("Download verification package is canonical dark, white on hover and focus", () => {
  assert.match(
    INDEX,
    /className="app-secondary-action app-secondary-action--filled rpt-row__action"/,
  );
  // The filled variant keeps its white label on hover; the base secondary
  // hover sets a dark `color` at equal specificity, which is what turned the
  // text dark on a dark ground.
  const PRIMITIVES = read("apps/web/components/app-primitives/app-primitives.css");
  assert.match(
    PRIMITIVES,
    /\.app-secondary-action--filled:hover:not\(:disabled\) \{[\s\S]{0,160}color: (#ffffff|rgb\(255, 255, 255\)|var\(--ink-inverse\))/,
  );
});

test("the summary value uses the canonical metric typography", () => {
  // The digits once rendered in the browser's default numeric face. The
  // compact summary uses the canonical card, whose value sets tabular figures.
  const PRIMITIVES = read("apps/web/components/app-primitives/app-primitives.css");
  assert.match(PRIMITIVES, /\.app-metric-card__value \{[\s\S]{0,300}font-variant-numeric: tabular-nums;/);
  assert.match(INDEX, /className="app-metric-card__value"/);
  assert.match(CSS, /\.rpt-summary__grid \{[\s\S]{0,300}repeat\(4, minmax\(0, 1fr\)\)/);
});

// ---------------------------------------------------------------------------
// Pagination, totals, and the 25-row cap
// ---------------------------------------------------------------------------

const ROUTES = read("services/api/src/routes/case-workspace.routes.ts");

test("the list exposes a TOTAL, counted on the same predicate as the page", () => {
  // `Artifacts · 25` was `items.length` — the page size announced as if it
  // were the answer, on a workspace with 278 reports.
  assert.match(AGGREGATOR, /const total = await prisma\.evidence\.count\(\{/);
  assert.match(TYPES, /\n {6}total: number \| null;/);
  assert.match(INDEX, /sections\.artifacts\.total \?\? sections\.artifacts\.items\.length/);
  // NEVER derived from the rows.
  assert.doesNotMatch(INDEX, /title=\{`Artifacts · \$\{sections\.artifacts\.items\.length\}`\}/);
});

test("a 25-row page can describe a larger total", () => {
  // The page size is named once and the page count derives from the server's
  // total, so 278 renders as 25 rows across 12 pages rather than as 25.
  assert.match(INDEX, /const REPORTS_PAGE_SIZE = 25;/);
  assert.match(
    INDEX,
    /Math\.max\(1, Math\.ceil\(sections\.artifacts\.total \/ REPORTS_PAGE_SIZE\)\)/,
  );
});

test("Next reaches different records, and Previous comes back", () => {
  // Cursor pagination: the stack is the history. Next pushes the server's own
  // `nextCursor`, Previous pops — so page 2 is a different query, not a
  // client-side slice of the same 25 rows.
  assert.match(INDEX, /const \[cursors, setCursors\] = useState<string\[\]>\(\[\]\)/);
  // T-146 (stage F) — a cursor keeps the list that issued it.
  assert.match(INDEX, /setCursors\(\(c\) => \[\.\.\.c, userScopedView \? `\$\{USER_SCOPED_CURSOR_PREFIX\}\$\{next\}` : next\]\)/);
  assert.match(INDEX, /setCursors\(\(c\) => c\.slice\(0, -1\)\)/);
  assert.match(INDEX, /params\.set\("cursor", currentCursor\)/);
  // Both ends are truthfully disabled.
  assert.match(INDEX, /disabled=\{page <= 1 \|\| refreshing\}/);
  assert.match(INDEX, /disabled=\{!sections\.artifacts\.nextCursor \|\| refreshing\}/);
});

test("the lifecycle filter is a QUERY predicate, not a post-pagination slice", () => {
  // THE CAP BUG. `filterByLifecycle(items, …)` ran over the 25 rows already
  // fetched, so "Report pending" searched 9% of a 278-record workspace and
  // reported a count from that slice.
  assert.match(AGGREGATOR, /function lifecycleWhere\(/);
  assert.match(AGGREGATOR, /if \(clause\) \(whereBase\.AND as Prisma\.EvidenceWhereInput\[\]\)\.push\(clause\)/);
  assert.match(AGGREGATOR, /if \(statusClause\) \(whereBase\.AND as Prisma\.EvidenceWhereInput\[\]\)\.push\(statusClause\)/);
  assert.doesNotMatch(
    code(AGGREGATOR),
    /const filtered = filterByLifecycle\(items,/,
    "the filter must not run after pagination",
  );
});

test("every filter maps to a predicate over the full dataset", () => {
  const block = AGGREGATOR.slice(
    AGGREGATOR.indexOf("function lifecycleWhere("),
    AGGREGATOR.indexOf("function filterByLifecycle("),
  );
  const cases: Array<[string, RegExp]> = [
    ["all", /case "all":\s*\n\s*return null;/],
    ["report_ready", /case "report_ready":[\s\S]{0,200}reportReady/],
    ["report_pending", /case "report_pending":[\s\S]{0,200}reportPending/],
    ["package_ready", /case "package_ready":[\s\S]{0,200}packageReady/],
    ["package_failed", /case "package_failed":[\s\S]{0,200}packageFailed/],
    ["package_blocked", /case "package_blocked":[\s\S]{0,200}packageBlocked/],
  ];
  for (const [key, re] of cases) {
    assert.match(block, re, `${key} has no full-dataset predicate`);
  }
  // Pending is "no package AND not blocked" — the two are disjoint. The
  // classifier walks the WHOLE workspace in id-ordered batches, never a sample.
  assert.match(AGGREGATOR, /packageBlocked \? "BLOCKED" : rawPackageGeneration/);
  assert.match(AGGREGATOR, /id: \{ gt: after \}/);
});

test("changing filter or search resets to page 1", () => {
  // A cursor names a position in ONE ordered result set; carrying it into a
  // different query points at a row that may not be in it.
  assert.match(INDEX, /const changeFilters = useCallback\(\(next: ReportsFilters\) => \{\s*\n\s*setFilters\(next\);\s*\n\s*setCursors\(\[\]\);/);
  // Every control goes through it: search, status, advanced, sort, metrics.
  assert.match(INDEX, /onChange=\{\(e\) => patchFilters\(\{ q: e\.target\.value\.slice\(0, 80\) \}\)\}/);
  assert.match(INDEX, /onClick=\{\(\) => patchFilters\(\{ status: st \}\)\}/);
  assert.match(INDEX, /onClick=\{\(\) => changeFilters\(applyOnly\(filters, m\.apply\)\)\}/);
  assert.doesNotMatch(INDEX, /setFilters\((?!next)/);
});

test("the list asks the server to skip the workspace aggregations", () => {
  // THE PERFORMANCE FIX. Six aggregate counts a filter cannot change were
  // recomputed on every list request.
  assert.match(AGGREGATOR, /if \(input\.includeSummary === false\) \{/);
  assert.match(AGGREGATOR, /summary = \{ status: "skipped", data: null \};/);
  assert.match(ROUTES, /summary: z\.enum\(\["0", "1"\]\)\.optional\(\)/);
  assert.match(ROUTES, /includeSummary: query\.summary !== "0"/);
});

test("a stale response cannot overwrite a newer query", () => {
  // Three quick filter clicks start three requests; without this the slowest
  // wins and the list shows a filter the operator already left.
  assert.match(INDEX, /const generation = \(listGeneration\.current \+= 1\)/);
  assert.match(INDEX, /listAbort\.current\?\.abort\(\)/);
  assert.match(INDEX, /const isCurrent = \(\) => generation === listGeneration\.current/);
  assert.match(INDEX, /signal: controller\.signal/);
  assert.match(INDEX, /if \(!isCurrent\(\)\) return;/);
  assert.match(INDEX, /"AbortError"/);
});

test("the empty state distinguishes no data from no matches", () => {
  assert.match(INDEX, /<ReportsEmptyState filtered=\{filtered\} onClear=\{clearFilters\} copy=\{copy\} \/>/);
  assert.match(INDEX, /data-reports-empty-kind=\{filtered \? "no_match" : "no_data"\}/);
  const COPY = read("packages/shared/src/reports-copy.ts");
  assert.match(COPY, /filteredTitle: "No records match these filters"/);
  assert.match(COPY, /workspaceTitle: "No reports yet"/);
});

test("the empty-state CTA is canonical purple, and the coral CTA is gone", () => {
  const empty = INDEX.slice(INDEX.indexOf("function ReportsEmptyState"));
  assert.match(empty, /className="app-primary-action"/);
  assert.doesNotMatch(code(empty), /--btn-primary-bg/);
  assert.doesNotMatch(code(empty), /cc-quick-action/);
  // "Open evidence" only where it answers the sentence above it; a filter
  // that matched nothing offers the way back instead.
  assert.match(empty, /filtered \? \(\s*<button[\s\S]{0,200}onClick=\{onClear\}/);
});

test("the coral CTA token keeps its legitimate consumers", () => {
  // The goal was to stop USING it on Reports, not to delete a token other
  // surfaces own.
  const BUTTON = read("apps/web/components/ui/Button.tsx");
  assert.match(BUTTON, /--btn-primary-bg/);
});

test("FREE renders the same Reports shell — no upgrade banner above it", () => {
  // `FreeReportsLockedNotice` was stacked above the page for any workspace
  // whose projected plan excluded reports, so the surface opened with an
  // upgrade panel and a feature checklist while the operator's existing
  // reports sat underneath it. Every plan now gets the same shell.
  //
  // This asserts PRESENTATION only. Entitlement is unchanged and still
  // authoritative at the backend and in the row-level controls, which read the
  // server-projected capability — a plan that does not include reports still
  // cannot generate or download one.
  // Comments stripped: the file EXPLAINS which panel was removed, and a guard
  // that tripped on its own rationale would be deleted by the next reader.
  const ROUTE = code(read("apps/web/app/(app)/reports/page.tsx"));
  assert.doesNotMatch(ROUTE, /FreeReportsLockedNotice/);
  assert.doesNotMatch(ROUTE, /usePlanFeature/);
  assert.doesNotMatch(ROUTE, /reportsIncluded/);
  // …and it is not swapped for another conditional plan surface: the gate
  // renders the index, unconditionally.
  assert.match(
    ROUTE,
    /<PageRouteGate routeId="workspace\.reports">\s*\n\s*<Suspense fallback=\{null\}>\s*\n\s*<ReportsIndex \/>\s*\n\s*<\/Suspense>\s*\n\s*<\/PageRouteGate>/,
  );
});
