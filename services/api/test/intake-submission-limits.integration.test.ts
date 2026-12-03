/**
 * INTAKE SUBMISSION LIMITS — creation defaults, the effective limits the
 * public link states, the rate-limit budget the public routes say out loud,
 * the byte limit enforced at registration (and under concurrency), and a
 * refused finalization the contributor recovers from.
 *
 * Storage is the same in-memory double the intake race suite uses; a size
 * override lets a "stored" object be larger than its bytes so the 1 GiB seal
 * limit is exercised without moving a gigabyte.
 */
import { createHash, randomUUID } from "node:crypto";
import { Readable } from "node:stream";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  INTAKE_FILES_PER_SUBMISSION_DEFAULT,
  INTAKE_FILES_PER_SUBMISSION_MAX,
  intakeConsentDisclosureText,
  readMaxEvidenceSizeBytes,
} from "@proovra/shared";

import type { IntegrationHarness } from "./integration-harness.js";

const objects = vi.hoisted(() => new Map<string, Buffer>());
/** A stored object's size as HEAD reports it, when it should differ from its bytes. */
const sizeOverride = vi.hoisted(() => new Map<string, number>());

vi.mock("../src/storage.js", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const id = (p: { bucket: string; key: string }) => `${p.bucket}/${p.key}`;
  return {
    ...actual,
    getPublicBaseUrl: () => null,
    presignPutObject: async (p: { bucket: string; key: string }) =>
      `http://127.0.0.1:59000/${p.bucket}/${p.key}?presigned=${randomUUID()}`,
    headObject: async (p: { bucket: string; key: string }) => {
      const b = objects.get(id(p));
      if (!b) throw Object.assign(new Error("NotFound"), { name: "NotFound" });
      return {
        sizeBytes: sizeOverride.get(id(p)) ?? b.length,
        versionId: "v1",
        contentType: "text/plain",
        etag: null,
        metadata: null,
        objectLockMode: null,
        objectLockRetainUntilDate: null,
        objectLockLegalHoldStatus: null,
      };
    },
    getObjectStream: async (p: { bucket: string; key: string }) => {
      const b = objects.get(id(p));
      if (!b) throw Object.assign(new Error("NotFound"), { name: "NotFound" });
      return Readable.from([b]);
    },
    applyDefaultObjectRetention: async () => ({ applied: false, reason: "test_store" }),
    putObjectBuffer: async (p: { bucket: string; key: string; body: Buffer }) => {
      objects.set(id(p), Buffer.from(p.body));
    },
  };
});

describe("Intake submission limits (live PostgreSQL 16)", () => {
  let ip = "";
  const freshIp = () => {
    ip = `198.18.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}`;
  };
  let h: IntegrationHarness;
  let prisma: (typeof import("../src/db.js"))["prisma"];

  beforeAll(async () => {
    process.env.WORKFLOW_INTAKE_LINKS_ENABLED = "true";
    process.env.WORKFLOW_INTAKE_TOKEN_SECRET = "limits-throwaway-intake-hmac-0123456789abcdef";
    process.env.TSA_ENABLED = "false";
    const { bootIntegrationHarness } = await import("./integration-harness.js");
    h = await bootIntegrationHarness();
    ({ prisma } = await import("../src/db.js"));
    await prisma.team.update({ where: { id: h.fixtures.teamA.teamId }, data: { billingPlan: "TEAM", billingStatus: "ACTIVE" } });
  }, 180_000);
  afterAll(async () => {
    await h?.cleanup();
  });

  async function create(extra: Record<string, unknown>) {
    const A = h.fixtures.teamA;
    return h.app.inject({
      method: "POST",
      url: "/v1/workflow/intake-links",
      headers: { authorization: `Bearer ${A.ownerToken}` },
      payload: {
        teamId: A.teamId,
        workflowTemplateSlug: "general-evidence-record",
        recipientLabel: "limits",
        intakeMode: "EXTERNAL_REUSABLE",
        expiresAtUtc: new Date(Date.now() + 3_600_000).toISOString(),
        ...extra,
      },
    });
  }
  async function mint(extra: Record<string, unknown>) {
    const r = await create(extra);
    expect(r.statusCode, r.body).toBe(201);
    const body = r.json() as { rawToken: string; link?: { id: string }; id?: string };
    return { token: encodeURIComponent(body.rawToken), id: body.link?.id ?? body.id! };
  }
  async function open(t: string) {
    freshIp();
    const boot = await h.app.inject({ remoteAddress: ip, method: "GET", url: `/v1/external-intake/${t}` });
    expect(boot.statusCode, boot.body).toBe(200);
    const opened = boot.json() as {
      session: { id: string };
      link: { consentPolicyVersion: string | null; consentDisclosureText: string | null; maxFileCountPerSession: number; maxFileBytes: number; maxSubmissionBytes: number };
    };
    const consent = await h.app.inject({
      remoteAddress: ip,
      method: "POST",
      url: `/v1/external-intake/${t}/sessions/${opened.session.id}/consent`,
      payload: {
        consent: {
          acceptedAtUtc: new Date().toISOString(),
          policyVersion: opened.link.consentPolicyVersion || "v1",
          disclosureTextHash: createHash("sha256").update(intakeConsentDisclosureText(opened.link.consentDisclosureText)).digest("hex"),
          termsAcknowledged: true,
          identityDisclosed: true,
          ipHash: null,
          userAgent: null,
        },
      },
    });
    expect(consent.statusCode, consent.body).toBeLessThan(300);
    return { sid: opened.session.id, link: opened.link, headers: boot.headers };
  }
  const part = (i: number, sizeBytes: number, name = `f${i}.txt`) => ({
    partIndex: i,
    mimeType: "text/plain",
    originalFileName: name,
    sizeBytes,
    checksumSha256Base64: createHash("sha256").update(`x${i}`).digest("base64"),
    webkitRelativePath: null,
  });
  const postPart = (t: string, sid: string, body: Record<string, unknown>) =>
    h.app.inject({ remoteAddress: ip, method: "POST", url: `/v1/external-intake/${t}/sessions/${sid}/parts`, payload: body });
  async function store(partId: string, bytes: Buffer, reportedSize?: number) {
    const p = await prisma.evidencePart.findUniqueOrThrow({ where: { id: partId }, select: { storageBucket: true, storageKey: true } });
    const key = `${p.storageBucket}/${p.storageKey}`;
    objects.set(key, bytes);
    if (reportedSize !== undefined) sizeOverride.set(key, reportedSize);
  }

  it("a new link without a stated limit stores the default; null keeps the maximum; a stated limit is kept", async () => {
    const omitted = await mint({});
    const explicitNull = await mint({ maxFileCountPerSession: null });
    const ten = await mint({ maxFileCountPerSession: 10 });
    const rows = await prisma.workflowIntakeLink.findMany({
      where: { id: { in: [omitted.id, explicitNull.id, ten.id] } },
      select: { id: true, maxFileCountPerSession: true },
    });
    const byId = new Map(rows.map((r) => [r.id, r.maxFileCountPerSession]));
    expect(byId.get(omitted.id)).toBe(INTAKE_FILES_PER_SUBMISSION_DEFAULT);
    expect(byId.get(explicitNull.id)).toBeNull();
    expect(byId.get(ten.id)).toBe(10);

    // What a contributor is told: the EFFECTIVE limits, never "none".
    expect((await open(omitted.token)).link.maxFileCountPerSession).toBe(50);
    expect((await open(explicitNull.token)).link.maxFileCountPerSession).toBe(INTAKE_FILES_PER_SUBMISSION_MAX);
    const tenView = await open(ten.token);
    expect(tenView.link.maxFileCountPerSession).toBe(10);
    expect(tenView.link.maxSubmissionBytes).toBe(readMaxEvidenceSizeBytes());
    expect(tenView.link.maxFileBytes).toBeLessThanOrEqual(readMaxEvidenceSizeBytes());
  }, 120_000);

  it("the creation range is 1..200", async () => {
    expect((await create({ maxFileCountPerSession: 0 })).statusCode).toBe(400);
    expect((await create({ maxFileCountPerSession: 201 })).statusCode).toBe(400);
    expect((await create({ maxFileCountPerSession: 1 })).statusCode).toBe(201);
    expect((await create({ maxFileCountPerSession: 200 })).statusCode).toBe(201);
  }, 120_000);

  it("a link's stricter byte limit is the effective submission limit", async () => {
    const l = await mint({ maxBytesPerSession: 1024 * 1024 });
    expect((await open(l.token)).link.maxSubmissionBytes).toBe(1024 * 1024);
  }, 120_000);

  it("every public answer states the budget; a refusal says when to come back", async () => {
    const l = await mint({});
    const { sid, headers } = await open(l.token);
    expect(Number(headers["ratelimit-limit"])).toBeGreaterThan(0);
    expect(Number(headers["ratelimit-remaining"])).toBeGreaterThanOrEqual(0);
    expect(Number(headers["ratelimit-reset"])).toBeGreaterThanOrEqual(0);
    // Spend the link's per-minute budget (20; two were spent on open + consent).
    let refused: Awaited<ReturnType<typeof postPart>> | null = null;
    for (let i = 0; i < 25 && !refused; i += 1) {
      const r = await postPart(l.token, sid, part(i, 1));
      if (r.statusCode === 429) refused = r;
    }
    expect(refused, "the per-link limit was never reached").not.toBeNull();
    const retryAfter = Number(refused!.headers["retry-after"]);
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(60);
    expect(refused!.headers["ratelimit-remaining"]).toBe("0");
    expect(refused!.json()).toMatchObject({ error: { code: "RATE_LIMITED", scope: "token", retryAfterSec: retryAfter } });
  }, 120_000);

  it("registration refuses a file that would take the submission past 1 GiB — also under concurrency", async () => {
    const max = readMaxEvidenceSizeBytes();
    const big = Math.floor(max * 0.6);
    const l = await mint({});
    const { sid } = await open(l.token);
    const [a, b] = await Promise.all([postPart(l.token, sid, part(0, big)), postPart(l.token, sid, part(1, big))]);
    expect([a.statusCode, b.statusCode].sort(), `${a.body} | ${b.body}`).toEqual([201, 413]);
    const refused = a.statusCode === 413 ? a : b;
    expect(refused.json()).toMatchObject({ error: { code: "SUBMISSION_TOO_LARGE", maxBytes: max } });
    // A file that fits beside it is still accepted.
    const small = await postPart(l.token, sid, part(2, 1000));
    expect(small.statusCode, small.body).toBe(201);
  }, 120_000);

  it("a seal refused for size leaves the files staged; removing one and submitting again succeeds", async () => {
    const max = readMaxEvidenceSizeBytes();
    const l = await mint({});
    const { sid } = await open(l.token);
    const a = await postPart(l.token, sid, part(0, 10));
    const b = await postPart(l.token, sid, part(1, 10));
    expect([a.statusCode, b.statusCode]).toEqual([201, 201]);
    const aId = (a.json() as { part: { id: string } }).part.id;
    const bId = (b.json() as { part: { id: string } }).part.id;
    await store(aId, Buffer.from("x0"));
    // What is stored is larger than what was declared: the seal measures it.
    await store(bId, Buffer.from("x1"), max);
    const first = await h.app.inject({ remoteAddress: ip, method: "POST", url: `/v1/external-intake/${l.token}/sessions/${sid}/submit`, payload: {} });
    expect(first.statusCode, first.body).toBe(413);
    expect(first.json()).toMatchObject({ error: { code: "SUBMISSION_TOO_LARGE" } });
    // Nothing was sealed and the use was given back.
    const session = await prisma.workflowIntakeSession.findUniqueOrThrow({ where: { id: sid }, select: { evidenceId: true, status: true } });
    const ev = await prisma.evidence.findUniqueOrThrow({ where: { id: session.evidenceId! }, select: { status: true } });
    expect(["SIGNED", "REPORTED"]).not.toContain(ev.status);
    // Recovery: take the oversized file out, submit again.
    const del = await h.app.inject({ remoteAddress: ip, method: "DELETE", url: `/v1/external-intake/${l.token}/sessions/${sid}/parts/${bId}` });
    expect(del.statusCode, del.body).toBeLessThan(300);
    const second = await h.app.inject({ remoteAddress: ip, method: "POST", url: `/v1/external-intake/${l.token}/sessions/${sid}/submit`, payload: {} });
    expect(second.statusCode, second.body).toBe(200);
    const parts = await prisma.evidencePart.findMany({ where: { evidenceId: session.evidenceId! }, select: { id: true } });
    expect(parts.map((p) => p.id)).toEqual([aId]);
  }, 120_000);
});
