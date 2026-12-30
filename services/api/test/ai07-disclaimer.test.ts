import { expect, it, vi } from "vitest";
import { OpenAiProvider } from "../src/services/ai/openai-provider.js";
import { AiTask, AiResultSchema } from "../src/services/ai/ai-types.js";
import { AI_LEGAL_DISCLAIMER } from "../src/services/ai/ai-policy.js";

const create = vi.hoisted(() => vi.fn());
vi.mock("openai", () => ({ default: class { responses = { create }; } }));
const base = { status: "ok", summary: "Metadata review complete.", warnings: [], suggestions: [], flags: [], legalDisclaimer: "x".repeat(401) };
async function check(change: Record<string, unknown> = {}) {
  const provider = new OpenAiProvider({ apiKey: "mock", chatModel: "mock", captureModel: "mock", evidenceCategorizationModel: "mock" });
  create.mockResolvedValueOnce({ output_text: JSON.stringify({ ...base, ...change }) });
  return provider.run(AiTask.EVIDENCE_METADATA_CATEGORIZATION, {});
}

it("enforces the canonical advisory and tolerates a legacy oversized disclaimer", async () => {
  expect(AiResultSchema.safeParse(base).success).toBe(false);
  const result = await check();
  expect(result.status).toBe("ok");
  expect(result.legalDisclaimer).toBe(AI_LEGAL_DISCLAIMER);
  expect(create.mock.calls[0]?.[0].text.format.schema.properties.legalDisclaimer.enum).toEqual([AI_LEGAL_DISCLAIMER]);
});
it("still rejects invalid fields", async () => {
  for (const change of [{ summary: "s".repeat(1001) }, { flags: [{}] }, { legalDisclaimer: null }, { legalDisclaimer: " " }, { legalDisclaimer: undefined }]) {
    expect((await check(change)).status).toBe("error");
  }
});
it("still applies the server claim policy", async () => {
  expect((await check({summary: "This evidence is authentic."})).status).toBe("blocked");
});
