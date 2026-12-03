/**
 * `.app-field-label` — ONE declaration, product-wide.
 *
 * There were two. The canonical primitive in `app-primitives.css` set the
 * label tier (12.5px, weight 600, `--app-ink-label`); a second copy near the
 * bottom of `globals.css`, written for a dark admin shell that never used it,
 * set 11px uppercase weight-800 in `rgba(194, 204, 201, 0.56)`.
 *
 * Both are a single class, so specificity ties and SOURCE ORDER decides. The
 * primitive is `@import`ed at the top of `globals.css`, so the pale rule won —
 * and every field label in the authenticated product was painted at 56% alpha
 * on a light surface. It read as helper text, and no component could see why,
 * because nothing in any component or route stylesheet mentioned it.
 *
 * A duplicate that loses is invisible. A duplicate that wins is a second
 * authority. This test allows neither.
 */
import { strict as assert } from "node:assert";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const WEB = resolve(dirname(__filename), "..");
const read = (rel: string) => readFileSync(resolve(WEB, rel), "utf8");

const PRIMITIVES = "components/app-primitives/app-primitives.css";

/** Every stylesheet the app cascade pulls in, in import order. */
function importedStylesheets(): string[] {
  const globals = read("app/globals.css");
  const imports = [...globals.matchAll(/@import\s+"([^"]+)"/g)].map((m) => m[1]!);
  return [
    ...imports
      .filter((p) => p.startsWith(".") && p.endsWith(".css"))
      .map((p) => resolve(WEB, "app", p).slice(WEB.length + 1).replace(/\\/g, "/")),
    "app/globals.css",
  ];
}

test("the field-label rule is declared exactly once, in the primitive", () => {
  const sheets = importedStylesheets();
  assert.ok(
    sheets.includes(PRIMITIVES),
    "the primitives sheet is no longer in the cascade",
  );

  const declaringSheets: string[] = [];
  for (const sheet of sheets) {
    // A RULE for the bare class — not a compound selector that merely mentions
    // it (`.app-field-label + p`, `.something .app-field-label`), which is a
    // contextual adjustment rather than a second definition of the tier.
    const rules = [...read(sheet).matchAll(/(^|\})\s*\.app-field-label\s*\{/gm)];
    if (rules.length > 0) declaringSheets.push(`${sheet} ×${rules.length}`);
  }
  assert.deepEqual(declaringSheets, [`${PRIMITIVES} ×1`]);
});

test("the one declaration is the label tier, not a pale uppercase variant", () => {
  const css = read(PRIMITIVES);
  const start = css.indexOf(".app-field-label {");
  const body = css.slice(start, css.indexOf("}", start));

  assert.match(body, /color:\s*var\(--app-ink-label\)/);
  assert.match(body, /font-weight:\s*600/);
  // The tier is legible at its size: no uppercase, no 11px, no alpha.
  assert.doesNotMatch(body, /text-transform/);
  assert.doesNotMatch(body, /rgba\(/);
  assert.match(body, /font-size:\s*12\.5px/);
});

test("the retired pale value is gone from the cascade entirely", () => {
  for (const sheet of importedStylesheets()) {
    assert.doesNotMatch(
      read(sheet),
      /\.app-field-label[^{}]*\{[^}]*rgba\(194,\s*204,\s*201/,
      `${sheet} still paints the retired pale label`,
    );
  }
});

// ===========================================================================
// The consumer inventory
// ===========================================================================

/** Every .tsx under the web app, with its path relative to `apps/web`. */
function webComponents(): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const root of ["app", "components", "lib"]) {
    (function walk(dir: string) {
      let entries: string[];
      try {
        entries = readdirSync(dir);
      } catch {
        return;
      }
      for (const entry of entries) {
        const p = join(dir, entry);
        if (statSync(p).isDirectory()) walk(p);
        else if (p.endsWith(".tsx")) {
          out.push([p.slice(WEB.length + 1).replace(/\\/g, "/"), readFileSync(p, "utf8")]);
        }
      }
    })(resolve(WEB, root));
  }
  return out;
}

/**
 * THE INVENTORY.
 *
 * Every file that renders the class, recorded so the blast radius of a change
 * to the one declaration is a fact rather than an estimate. `StatusChangeModal`
 * is listed and is NOT reachable in the running product — nothing imports it —
 * which is why the browser gate measures the other families instead of
 * pretending to visit this one.
 */
const EXPECTED_CONSUMERS = [
  // PHASE 7 — the reliability page's filter labels were page-local inline
  // styles with their own ink; they now name the one authority like every
  // other field label in the product.
  "app/(app)/operations/reliability/page.tsx",
  // TEAM-UI-SPEC (2026-11-23) — the advanced Team review pages and the External
  // Review panel/picker label their fields with the one authority (QC fail
  // form, disagreement resolution, reviewer workspace reasons, External Review
  // issue form and scope search). The review-layout gate opens these pages.
  "app/(app)/review/disagreements/page.tsx",
  "app/(app)/review/external/page.tsx",
  "app/(app)/review/qc/_section.tsx",
  "components/external-review/ExternalReviewSubjectPanel.tsx",
  "components/external-review/ReviewScopePicker.tsx",
  // TEAM-SPEC (2026-11-23) — the review inspector's decision form, the
  // adjudication panel and the canonical-Modal reason dialog (Reject, Pause,
  // Request info, Record response, escalation actions) label their fields with
  // the one authority instead of inline dark-theme styles. The review-layout
  // browser gate opens these dialogs and measures them.
  // TEAM-UI-SPEC round 3 §2 — the ONE decision panel (verdict + adjudication
  // in one form; AdjudicationPanel folded into it), the inspector's own
  // dialogs (reassign, escalate, archive) and the coding-schema card. The
  // review-layout gate opens the inspector dialogs and measures them.
  "app/(app)/reviewer-ops/[reviewId]/_components/DecisionLineagePanel.tsx",
  "app/(app)/reviewer-ops/[reviewId]/_components/DecisionPanel.tsx",
  "app/(app)/reviewer-ops/[reviewId]/_components/InspectorDialogs.tsx",
  "app/(app)/reviewer-ops/[reviewId]/page.tsx",
  "app/(app)/reviewer-ops/components/CodingSchemaBindingPanel.tsx",
  "app/(app)/reviewer-ops/components/ReviewerReasonModal.tsx",
  // The platform-admin evidence-credit grant. Its three fields carry the
  // canonical label, and the contrast of that label ON THE ADMIN SHELL is
  // asserted below rather than assumed — see the dark-surface test.
  "app/(app)/admin/users/[id]/EvidenceCreditGrant.tsx",
  // AUD-0039 — platform second-factor recovery, on the same admin user page and
  // in the same form shell (adm-credit-grant), so the admin-shell contrast
  // asserted for the grant is the contrast this reason label paints.
  "app/(app)/admin/users/[id]/PlatformFactorRecovery.tsx",
  // The team's ONE create-assignment dialog. It moved out of the Work tab so
  // the team header could open the SAME form instead of growing a second one;
  // its five fields carry the canonical label exactly as they did in the tab.
  "app/(app)/collaboration-teams/[teamId]/_components/CreateAssignmentModal.tsx",
  // 2026-10-28 — the Archive Collaboration Team confirmation (exact name and
  // reason fields) and the Lead recovery picker label with the same authority.
  "app/(app)/collaboration-teams/[teamId]/_components/ArchiveTeamDialog.tsx",
  "app/(app)/collaboration-teams/[teamId]/_components/LeadRecoveryBanner.tsx",
  "app/(app)/collaboration-teams/[teamId]/_tabs/AssignmentsTab.tsx",
  "app/(app)/collaboration-teams/[teamId]/_tabs/SettingsTab.tsx",
  "app/(app)/collaboration-teams/page.tsx",
  "app/(app)/intake-links/_components/LinkCreatedDialog.tsx",
  "app/(app)/intake-links/_components/wizard/fields.tsx",
  // The Operations workbench labels its ownership control with the canonical
  // field label, so the picker announces the same word the operator reads.
  "app/(app)/operations/_components/AssignmentControl.tsx",
  // The PUBLIC intake page. An external contributor's display-name field is
  // the one control on that page a person has to fill in, and it wears the
  // same label as every internal form rather than a local imitation.
  "app/intake/[token]/page.tsx",
  // WORKSPACE PEOPLE (`/people`, served by `/teams/[id]`). The invite dialog's
  // email and role fields. This page previously labelled its own controls with
  // a page-local uppercase letter-spaced treatment in its own ink, which is
  // exactly the second authority this gate exists to prevent; the redesign
  // deleted it and the two fields now name the one declaration.
  "app/(app)/teams/[id]/page.tsx",
  "components/cases-experience/matter-modals/StatusChangeModal.tsx",
  // Team responsibility on Case and Evidence detail. Its assign/edit dialog
  // labels team, assignee, priority, due and note with the canonical field
  // label, so the record-side form reads as the same form as the group's own
  // — which is the point of there being one writer behind both.
  "components/collaboration/TeamResponsibilityPanel.tsx",
  // MANAGE VERIFICATION PAGE (2026-10-18) — the withdrawal reason field.
  "components/evidence-outputs/ManageVerificationPagePanel.tsx",
  // Secure reviewer shares on Evidence Detail (ET-PKG-07). The create form
  // labels recipient, expiry, profile and use limit with the canonical field
  // label; what it paints under the Evidence Detail route stylesheet is
  // measured in e2e/evidence-detail-layout/verification-page-controls.spec.ts.
  "components/evidence-outputs/ReviewerSharesPanel.tsx",
  "components/search/SearchAuditLogPanel.tsx",
  // TEAM-UI-SPEC round 3 §1 — the review hub's own forms label their fields
  // with the one authority: the shared reviewer picker (console + queues),
  // the Review settings SLA policy form, and the SLA page's analytics
  // sub-headings. The review-layout browser gate opens the hub pages and
  // measures them. (2026-12-03: the Inbox's saved-view form, its only labelled
  // field, was removed with Review saved views, so ReviewInbox.tsx left the
  // inventory.)
  "app/(app)/reviewer-ops/sla/_sections.tsx",
  "components/reviewer-experience/ChallengeDecision.tsx",
  "components/reviewer-experience/ReviewerPickerModal.tsx",
  "components/reviewer-experience/ReviewerSlaPolicyPanel.tsx",
  // Closure 2026-11-29 (UX-03) — the reviewer criteria editor (Review settings
  // → Reviewer criteria) labels every field with the one authority; the
  // closure browser journey opens it and screenshots it at 1440/390.
  "app/(app)/settings/reviewer-criteria/_panel.tsx",
  // Coding templates (2026-12-01) — the coding template draft editor (Review
  // settings → Coding schemas → New template / Edit draft) labels every field
  // with the one authority, like the criteria editor beside it. Covered by the
  // render suite coding-schema-authoring.render.test.tsx; the review-layout
  // browser gate has NOT yet been extended to open the editor.
  "app/(app)/review/schemas/_template-editor.tsx",
];

test("the consumer inventory is exactly what the browser gates cover", () => {
  const found = webComponents()
    .filter(([, src]) => src.includes("app-field-label"))
    .map(([path]) => path)
    .sort();
  assert.deepEqual(
    found,
    [...EXPECTED_CONSUMERS].sort(),
    "a new consumer appeared, or one was removed — extend the browser gate to match",
  );
});

test("no consumer paints its own label ink, in any form", () => {
  const offenders: string[] = [];
  for (const [path, src] of webComponents()) {
    if (!src.includes("app-field-label")) continue;
    // Every element that carries the class, and the attributes beside it.
    const re = /className=\{?[`"'][^`"']*app-field-label[^`"']*[`"']\}?/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(src))) {
      // The label ELEMENT and everything it contains, bounded by its own
      // closing tag. A wider window catches the next component's styles; a
      // narrower one misses a coloured marker nested inside the label, which
      // is exactly where two of them were.
      const from = src.lastIndexOf("<", m.index);
      const close = src.indexOf("</label>", m.index);
      const end = close >= 0 ? close : src.indexOf(">", m.index);
      const subtree = src.slice(from, end);
      if (/style=\{\{[^}]*color/i.test(subtree)) {
        offenders.push(`${path} — inline colour inside a field label`);
      }
      // A second label class alongside would be a second authority by another
      // name.
      if (/app-field-label[^"'`]*\b(label|field)-[a-z-]*label\b/.test(m[0])) {
        offenders.push(`${path} — a competing label class: ${m[0]}`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});

test("no stylesheet in the cascade appends an override layer for the class", () => {
  const offenders: string[] = [];
  for (const sheet of importedStylesheets()) {
    const css = read(sheet);
    // Any rule that MENTIONS the class and also raises its own priority is an
    // override layer, whatever it is named.
    const re = /([^\n{}]*\.app-field-label[^\n{}]*)\{([^}]*)\}/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(css))) {
      const selector = m[1]!.trim();
      const body = m[2]!;
      if (/!important/.test(body)) {
        offenders.push(`${sheet}: ${selector} uses !important`);
      }
      // A compound selector that re-states the TIER (colour, size, weight,
      // case) is a second authority wearing a longer name.
      if (
        selector !== ".app-field-label" &&
        /(^|[^-])color:|font-weight:|font-size:|text-transform:/.test(body)
      ) {
        offenders.push(`${sheet}: ${selector} restates the label tier`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});

test("the admin shell needs no dark-surface treatment of its own", () => {
  const globals = read("app/globals.css");
  // The shell the pale rule was written beside declares no dark ground — it is
  // `position: relative` and nothing else — so there is no dark surface for a
  // scoped modifier to serve. THIS is the load-bearing claim, and it is the
  // reason the pale variant could be deleted.
  const start = globals.indexOf(".admin-premium-shell {");
  assert.ok(start >= 0, "the admin shell rule is gone; re-check this claim");
  const body = globals.slice(start, globals.indexOf("}", start));
  assert.doesNotMatch(body, /background/);
  assert.doesNotMatch(body, /color/);

  /*
   * PHASE 7 + MAIN — TWO PASSES REACHED THE SAME CONCLUSION HERE, AND THIS
   * KEEPS BOTH HALVES OF IT.
   *
   * This used to assert that NO admin surface rendered the class at all.
   * That was true when it was written and was offered as supporting
   * evidence, but it is not the requirement — it is a stronger claim that
   * happened to hold, and it made adding a labelled field to any admin page
   * fail a test about a deleted CSS variant. Two pages then did the right
   * thing and tripped it: the evidence-credit grant renders three of them
   * under /admin/users/:id, and /admin/platform/reliability replaced its
   * page-local inline label ink with the canonical class.
   *
   * What actually makes an admin consumer safe is the assertion ABOVE — the
   * shell supplies no dark ground for a label to disappear into. Measured in
   * Chrome against the admin user detail page: ink rgb(52, 64, 84) on
   * rgba(255, 255, 255, 0.92), which is 10.46:1 against the 4.5:1 WCAG AA
   * needs for small text.
   *
   * So the check becomes the thing that must stay true rather than an
   * absence that happened to be true: an admin consumer MAY render the
   * class, and may not carry a scoped variant that re-creates the deleted
   * modifier locally. A scoped override of the label INK is separately
   * forbidden by the override-layer test above, which rejects any selector
   * restating the tier whatever it is scoped to.
   */
  const adminConsumers = webComponents().filter(
    ([path, src]) =>
      path.startsWith("app/(app)/admin/") && src.includes("app-field-label"),
  );
  for (const [path, src] of adminConsumers) {
    assert.doesNotMatch(
      src,
      /app-field-label--[a-z]+/,
      `${path} must use the canonical label, not a scoped variant of it`,
    );
  }
});
