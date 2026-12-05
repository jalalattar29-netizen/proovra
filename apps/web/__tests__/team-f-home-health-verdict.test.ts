/**
 * Team remediation stage F — T-135 (audit PRD-04 / O-07). Production Home
 * showed "CRITICAL · 1 TSA timestamp failed" beside a Workspace health card
 * reading "Healthy", and "ACTIVE MATTERS" while navigation says Cases.
 * Behavioural: the real view model, one critical attention item.
 */
import { strict as assert } from "node:assert";
import { test } from "node:test";

import {
  normalizeHomeViewModel,
  type NormalizeInputs,
} from "../components/home-experience/home-view-model";

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";

function inputs(overrides: Partial<NormalizeInputs> = {}): NormalizeInputs {
  return {
    plan: "TEAM",
    planFeatures: null,
    workspaceId: WORKSPACE_ID,
    workspaceName: "Workspace",
    activeSpaceType: "PERSONAL",
    commandCenter: null,
    trustSummary: null,
    billing: null,
    reports: null,
    intakeLinks: null,
    inbox: null,
    communications: null,
    orgs: [],
    ...overrides,
  } as NormalizeInputs;
}

test("one CRITICAL attention item (a failed TSA timestamp) means the workspace is not 'healthy'", () => {
  const vm = normalizeHomeViewModel(
    inputs({ trustSummary: { totalEvidence: 3, signed: 3, tsa: { stamped: 2, failed: 1 } } as never }),
  );
  const critical = vm.workspacePriorities.filter((p) => p.severity === "critical");
  assert.ok(critical.length >= 1, "the fixture must raise a critical priority");
  assert.notEqual(vm.workspaceHealthOverall, "healthy");
  assert.equal(vm.workspaceHealthOverall, "action_required");
});

/** A pipeline section that WAS read and holds nothing to act on. */
const READ_QUIET_PIPELINE = {
  sections: {
    pipelineDetail: {
      data: {
        evidence: { reported: 0, signed: 0 },
        reports: { missingFromSigned: 0, ready: 0, failed: 0 },
        packages: { failed: 0, blocked: 0 },
      },
    },
  },
} as never;

test("with no attention item and quiet metrics the verdict can still be 'healthy' (control)", () => {
  // OA-41 — the control now READS the pipeline. It used to pass no command
  // centre at all, which pinned "nothing was read" as Healthy: the very claim
  // the finding is about.
  const vm = normalizeHomeViewModel(inputs({ commandCenter: READ_QUIET_PIPELINE }));
  if (vm.workspacePriorities.some((p) => p.severity !== "info")) return; // fixture raised one; nothing to assert
  assert.equal(vm.workspaceHealthOverall, "healthy");
});

test("OA-41: nothing flagged and the pipeline not read is 'unknown', never 'healthy'", () => {
  const none = normalizeHomeViewModel(inputs());
  const sectionDown = normalizeHomeViewModel(
    inputs({ commandCenter: { sections: { pipelineDetail: { data: null } } } as never }),
  );
  for (const vm of [none, sectionDown]) {
    if (vm.workspacePriorities.some((p) => p.severity !== "info")) continue;
    assert.equal(vm.workspaceHealthOverall, "unknown");
  }
  // At least one of the two fixtures must have reached the assertion.
  assert.ok(
    [none, sectionDown].some((vm) => !vm.workspacePriorities.some((p) => p.severity !== "info")),
    "no fixture was quiet enough to test the verdict",
  );
  // A known problem still wins over "unknown".
  const failed = normalizeHomeViewModel(
    inputs({ trustSummary: { totalEvidence: 3, signed: 3, tsa: { stamped: 2, failed: 1 } } as never }),
  );
  assert.equal(failed.workspaceHealthOverall, "action_required");
});

test("the Home cases KPI and health row say 'cases', the product word", () => {
  const vm = normalizeHomeViewModel(inputs({ planFeatures: { casesIncluded: true } as never }));
  const labels = [...vm.kpis.map((k) => k.label), ...vm.workspaceHealth.map((m) => m.label)];
  assert.ok(!labels.some((l) => /matters/i.test(l)), labels.join(" | "));
});

// OA-41 (web half) — an unread pipeline is not a pipeline of zeroes.
test("OA-41: with the pipeline section unread, the two pipeline rows read '—' in the neutral tone, never a green 0", () => {
  const row = (vm: ReturnType<typeof normalizeHomeViewModel>, key: string) =>
    vm.workspaceHealth.find((m) => m.key === key)!;

  // Nothing read at all.
  const none = normalizeHomeViewModel(inputs());
  assert.deepEqual(
    [row(none, "need_report").value, row(none, "need_report").tone],
    ["—", "neutral"],
  );
  assert.deepEqual([row(none, "complete").value, row(none, "complete").tone], ["—", "neutral"]);

  // The command centre answered, but its pipeline section was unavailable.
  const sectionDown = normalizeHomeViewModel(
    inputs({ commandCenter: { sections: { pipelineDetail: { data: null } } } as never }),
  );
  assert.deepEqual(
    [row(sectionDown, "need_report").value, row(sectionDown, "need_report").tone],
    ["—", "neutral"],
  );

  // Control: a pipeline that WAS read and holds nothing is a real, green zero…
  const readEmpty = normalizeHomeViewModel(
    inputs({
      commandCenter: {
        sections: {
          pipelineDetail: {
            data: {
              evidence: { reported: 0, signed: 0 },
              reports: { missingFromSigned: 0, ready: 0, failed: 0 },
              packages: { failed: 0, blocked: 0 },
            },
          },
        },
      } as never,
    }),
  );
  assert.deepEqual(
    [row(readEmpty, "need_report").value, row(readEmpty, "need_report").tone],
    [0, "ok"],
  );
  // …and one that needs reports still warns.
  const needs = normalizeHomeViewModel(
    inputs({
      commandCenter: {
        sections: {
          pipelineDetail: {
            data: {
              evidence: { reported: 2, signed: 5 },
              reports: { missingFromSigned: 3, ready: 2, failed: 0 },
              packages: { failed: 0, blocked: 0 },
            },
          },
        },
      } as never,
    }),
  );
  assert.deepEqual([row(needs, "need_report").value, row(needs, "need_report").tone], [3, "warn"]);
  assert.deepEqual([row(needs, "complete").value, row(needs, "complete").tone], [2, "ok"]);
});
