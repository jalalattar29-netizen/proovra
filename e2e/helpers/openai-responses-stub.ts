/**
 * 2026-12-02 (R697-03) — a deterministic, local stand-in for the AI provider,
 * for the Reviewer Copilot browser journey on an ISOLATED stack only.
 *
 * The API's OpenAI client sends requests to `OPENAI_BASE_URL`; the stack
 * points it at this server (127.0.0.1), so nothing leaves the machine and no
 * real key exists (test-stack-isolation: a key beside a stack-local base is not
 * live). It answers `POST /v1/responses` with one fixed, schema-valid Reviewer
 * Copilot brief that cites the first selected evidence record of the request,
 * and records every request so a journey can prove a disabled Copilot made no
 * provider call. It never sees or returns customer data beyond the ids the API
 * itself sent.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

export const STUB_BRIEF = "Deterministic test brief: the selected record has a complete custody chain and no open questions.";
export const ADVISORY_BOUNDARY_TEXT =
  "AI assistance is advisory only and does not determine truth, authenticity, authorship, identity, intent, liability, fraud, or legal admissibility.";

export type StubCall = { path: string; schema: string | null; at: number };

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/** The first selected evidence id the API sent, if any. */
function firstSelectedId(body: Record<string, unknown>): string | null {
  const input = Array.isArray(body.input) ? (body.input as Array<{ role?: string; content?: unknown }>) : [];
  const user = input.find((m) => m.role === "user");
  if (typeof user?.content !== "string") return null;
  try {
    const parsed = JSON.parse(user.content) as { untrusted_record_data?: { selectedEvidence?: Array<{ objectId?: unknown }> } };
    const id = parsed.untrusted_record_data?.selectedEvidence?.[0]?.objectId;
    return typeof id === "string" ? id : null;
  } catch {
    return null;
  }
}

export function reviewerBrief(evidenceId: string | null): Record<string, unknown> {
  return {
    reviewBrief: STUB_BRIEF,
    criteriaObservations: ["No reviewer criteria are set for this workspace."],
    missingContext: [],
    custodyObservations: ["Custody events are recorded in order."],
    verificationSignalObservations: [],
    unresolvedQuestions: [],
    conflictingMetadata: [],
    suggestedChecklist: ["Confirm the capture context with the submitter."],
    escalationPreparation: [],
    citations: evidenceId
      ? [{ type: "EVIDENCE_RECORD", objectId: evidenceId, displayLabel: "Selected evidence record", route: `/evidence/${evidenceId}`, objectVersion: null }]
      : [],
    advisoryBoundary: ADVISORY_BOUNDARY_TEXT,
  };
}

export async function startOpenAiResponsesStub(port: number): Promise<{ calls: StubCall[]; close: () => Promise<void> }> {
  const calls: StubCall[] = [];
  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      const raw = await readBody(req).catch(() => "");
      let body: Record<string, unknown> = {};
      try {
        body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      } catch {
        body = {};
      }
      const format = (body.text as { format?: { name?: unknown } } | undefined)?.format;
      calls.push({ path: req.url ?? "", schema: typeof format?.name === "string" ? format.name : null, at: Date.now() });
      if (req.method !== "POST" || !(req.url ?? "").endsWith("/responses")) {
        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: "not stubbed" } }));
        return;
      }
      const text = JSON.stringify(reviewerBrief(firstSelectedId(body)));
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          id: `resp_stub_${calls.length}`,
          object: "response",
          created_at: Math.floor(Date.now() / 1000),
          status: "completed",
          model: String(body.model ?? "stub"),
          output: [
            {
              id: `msg_stub_${calls.length}`,
              type: "message",
              role: "assistant",
              status: "completed",
              content: [{ type: "output_text", text, annotations: [] }],
            },
          ],
          usage: { input_tokens: 100, output_tokens: 50, total_tokens: 150 },
        }),
      );
    })();
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve());
  });
  return {
    calls,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
