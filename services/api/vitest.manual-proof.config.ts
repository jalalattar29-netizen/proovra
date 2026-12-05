/**
 * MANUAL PROOFS — runs that control something outside the test process.
 *
 * `test/manual/*.proof.ts` files are NOT collected by the unit or integration
 * projects (their names match neither include pattern), because each one needs
 * something a suite must not assume or touch on its own — for example a Redis
 * container it is allowed to `docker pause`
 * (test/manual/oa12-paused-redis.proof.ts). This config is the integration
 * config with only the include changed, so a proof runs with the same
 * isolation, harness and environment scrub.
 *
 *   npx vitest run --config vitest.manual-proof.config.ts
 */
import { defineConfig } from "vitest/config";

import integration from "./vitest.integration.config";

export default defineConfig({
  ...integration,
  test: {
    ...integration.test,
    include: ["test/manual/**/*.proof.ts"],
  },
});
