/**
 * PRA-A-07 — the worker's `report_generated` analytics row says what caused
 * the generation. It is written under the evidence OWNER for every run; only
 * a person's request (requested_by_user_id set, no machine) is "person".
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";
import { enclosingSource } from "../../../scripts/source-contract/index.mjs";

import { reportGenerationTrigger } from "../src/analytics-events.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const PROCESSOR = readFileSync(resolve(HERE, "../src/processor.ts"), "utf8");

describe("PRA-A-07 report_generated trigger", () => {
  it("a person's request is 'person' and names the requester", () => {
    expect(reportGenerationTrigger({ requestedByUserId: "u-1", requestedByMachineId: null })).toEqual({
      trigger: "person",
      requestedByUserId: "u-1",
    });
  });

  it("the completion fan-out after an intake submission, anchoring and other machine requests are 'system'", () => {
    for (const machine of ["api.evidence-complete", "ots-anchored-version", "api.output-hold-release"]) {
      expect(reportGenerationTrigger({ requestedByUserId: null, requestedByMachineId: machine })).toEqual({
        trigger: "system",
        requestedByUserId: null,
      });
      // A machine request that also names a user is still the machine's.
      expect(reportGenerationTrigger({ requestedByUserId: "u-1", requestedByMachineId: machine }).trigger).toBe("system");
    }
  });

  it("a request with no requester, or no request row at all, is 'system'", () => {
    expect(reportGenerationTrigger({ requestedByUserId: null, requestedByMachineId: null }).trigger).toBe("system");
    expect(reportGenerationTrigger(null).trigger).toBe("system");
  });

  it("the processor reads the requester from the run's request row and writes the trigger on the event", () => {
    expect(PROCESSOR).toMatch(
      /reportGenerationRequest\.findUnique\(\{\s*where: \{ id: command\.requestId \},\s*select: \{ purpose: true, requestedByUserId: true, requestedByMachineId: true \}/,
    );
    const at = PROCESSOR.indexOf('eventType: "report_generated"');
    expect(at).toBeGreaterThan(-1);
    const block = enclosingSource(PROCESSOR, 'eventType: "report_generated"', "object", { unique: true });
    expect(block).toMatch(/trigger: reportTrigger\.trigger/);
    expect(block).toMatch(/requestedByUserId: reportTrigger\.requestedByUserId/);
  });
});
