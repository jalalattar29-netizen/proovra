/** Early detection of the post-release regression contracts; no full suite is removed. */
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function main() {
  const apiRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const webRoot = resolve(apiRoot, "../../apps/web");
  const webGuard = spawnSync(process.execPath, [
    resolve(webRoot, "scripts/run-tests.mjs"),
    "local-fixture-env-isolation.test.mjs",
  ], { cwd: webRoot, env: process.env, stdio: "inherit" });
  if (webGuard.error) console.error(webGuard.error.message);
  if (webGuard.status !== 0) process.exit(webGuard.status ?? 1);
  const require = createRequire(import.meta.url);
  const runner = resolve(dirname(require.resolve("vitest/package.json")), "vitest.mjs");
  const sourceOnly = process.argv.includes("--source-only");
  const files = [
    "test/external-intake-review-workflow.test.ts",
    "test/intake-customer-id.test.ts",
    "test/operations-condition-persona-matrix.test.ts",
    "test/operations-security-destination.test.ts",
    "test/external-intake-source-summary.service.test.ts",
    "test/recipient-contact-disclosure.test.ts",
    "test/operations-remediation-registry.test.ts",
    "test/internal-grant-rollout.test.ts",
    "test/phase-12-convergence-guard.test.ts",
    "test/phase-12-point5-provider-key-projection.test.ts",
    "test/phase-12-point5-queue-integrity-gate.test.ts",
    "test/phase-12-point5-topology-gate.test.ts",
    "test/phase-32-7-2-security-event-mapping-drift.test.ts",
    "test/phase-admin-users.test.ts",
    "test/phase-r8-enterprise-identity-security.test.ts",
    "test/stored-object-probe-timeout.test.ts",
    "test/ci-rpc-timeout-excusal.test.ts",
  ];
  if (!sourceOnly) files.push(
    "test/phase-12-point5-sweep-integrity-matrix.test.ts",
    "test/phase-12-point5-family-proof-gate.test.ts",
  );
  const checks = [files];
  if (!sourceOnly) checks.push(["test/phase-0-audit-self-reference.test.ts"]);
  for (const group of checks) {
    console.log("Preflight: " + group.join(", "));
    const result = spawnSync(process.execPath, [runner, "run", "--maxWorkers=2", ...group], {
      cwd: apiRoot, env: process.env, stdio: "inherit",
    });
    if (result.error) console.error(result.error.message);
    if (result.status !== 0) process.exit(result.status ?? 1);
  }
  console.log(sourceOnly ? "SOURCE_PREFLIGHT_PASSED (proof-dependent checks still required)" : "REMEDIATION_PREFLIGHT_PASSED");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main();
}
