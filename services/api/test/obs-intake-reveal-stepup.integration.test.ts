import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { IntegrationHarness } from "./integration-harness.js";

type Prisma = import("@prisma/client").PrismaClient;

describe("Intake contact reads — authorized, audited, no MFA enrollment (live PostgreSQL)", () => {
  let h: IntegrationHarness;
  let prisma: Prisma;

  const EMAIL = `obs-reveal-${randomUUID().slice(0, 8)}@contact.test`;
  const PHONE = "+15553217654";
  const SUBMITTER = `obs-submitter-${randomUUID().slice(0, 8)}@contact.test`;
  let linkId: string;
  let evidenceId: string;

  const A = () => h.fixtures.teamA;
  const B = () => h.fixtures.teamB;
  const linkUrl = (id: string) => `/v1/workflow/intake-links/${id}/recipient-contact`;
  const submitterUrl = (id: string) => `/v1/evidence/${id}/submitter-contact`;
  const post = (path: string, token: string, headers: Record<string, string> = {}) =>
    h.app.inject({ method: "POST", url: path, headers: { authorization: `Bearer ${token}`, ...headers }, payload: {} });
  const code = (res: { json: () => unknown }) => (res.json() as { error?: { code?: string } }).error?.code;
  const audits = (action: string, resourceId: string) =>
    prisma.adminAuditLog.findMany({ where: { action, resourceId } });
  const LINK_AUDIT = "workflow_intake_link.recipient_contact.revealed";
  const SUBMITTER_AUDIT = "evidence.submitter_contact.revealed";

  async function seedLink() {
    return (
      await prisma.workflowIntakeLink.create({
        data: {
          teamId: A().teamId,
          workflowTemplateSlug: "obs-reveal-proof",
          workflowTemplateVersion: 1,
          workflowTemplateSnapshot: {},
          intakeMode: "EXTERNAL_ONE_TIME",
          allowedAcceptedKinds: [],
          ipAllowlistCidrs: [],
          createdByUserId: A().ownerUserId,
          tokenHash: randomUUID().replace(/-/g, ""),
          recipientEmail: EMAIL,
          recipientPhone: PHONE,
          expiresAtUtc: new Date(Date.now() + 86_400_000),
        } as never,
        select: { id: true },
      })
    ).id;
  }

  beforeAll(async () => {
    process.env.WORKFLOW_INTAKE_LINKS_ENABLED = "true";
    process.env.WORKFLOW_INTAKE_TOKEN_SECRET = process.env.WORKFLOW_INTAKE_TOKEN_SECRET ?? "obs-reveal-throwaway-intake-hmac-0123456789abcdef";
    const { bootIntegrationHarness } = await import("./integration-harness.js");
    h = await bootIntegrationHarness();
    prisma = (await import("../src/db.js")).prisma as unknown as Prisma;
    linkId = await seedLink();
    const team = await prisma.team.findUniqueOrThrow({ where: { id: A().teamId }, select: { organizationId: true } });
    evidenceId = (
      await prisma.evidence.create({
        data: {
          title: `obs-reveal intake ${randomUUID().slice(0, 6)}`,
          type: "PHOTO",
          status: "CREATED",
          teamId: A().teamId,
          organizationId: team.organizationId,
          ownerUserId: A().ownerUserId,
          acquisitionMode: "SECURE_INTAKE_LINK",
          acquisitionModeSource: "RECORDED_AT_CREATION",
          submittedByEmail: SUBMITTER,
        } as never,
        select: { id: true },
      })
    ).id;
    await prisma.workflowIntakeSession.create({ data: {
      intakeLinkId: linkId, evidenceId,
      expiresAtUtc: new Date(Date.now() + 86_400_000),
      submitterEmail: SUBMITTER, submitterPhone: PHONE,
    } });
  }, 900_000);

  afterAll(async () => {
    await h?.cleanup();
  }, 300_000);

  it("list and evidence summary show full contact only to a caller with disclosure authority", async () => {
    const get = (url: string, token: string) => h.app.inject({ method: "GET", url, headers: { authorization: `Bearer ${token}` } });
    const listed = await get(`/v1/workflow/intake-links?teamId=${A().teamId}`, A().memberToken);
    expect(listed.statusCode, listed.body).toBe(200);
    const item = listed.json().items.find((row: { link: { id: string } }) => row.link.id === linkId);
    expect(item.link.recipientPhone).toBe(PHONE);
    expect(item.link.recipientEmail).toBe(EMAIL);
    const detail = await get(`/v1/evidence/${evidenceId}/external-intake-summary`, A().memberToken);
    expect(detail.statusCode, detail.body).toBe(200);
    expect(detail.json().summary.link.recipientPhone).toBe(PHONE);
    expect(detail.json().summary.session.submitterEmail).toBe(SUBMITTER);
    const viewer = await get(`/v1/workflow/intake-links?teamId=${A().teamId}`, A().viewerToken);
    expect(viewer.statusCode, viewer.body).toBe(200);
    expect(viewer.body).not.toContain(EMAIL);
    expect(viewer.body).not.toContain(PHONE);
    const foreign = await get(`/v1/evidence/${evidenceId}/external-intake-summary`, B().ownerToken);
    expect(foreign.statusCode, foreign.body).toBe(404);
    expect(foreign.body).not.toContain(PHONE);
  });

  describe("intake link recipient contact", () => {
    it("an authorized member can read and reread the contact without a challenge; each explicit read is audited", async () => {
      for (let attempt = 1; attempt <= 2; attempt++) {
        const res = await post(linkUrl(linkId), A().memberToken);
        expect(res.statusCode, res.body).toBe(200);
        expect(res.json()).toEqual({ recipientContact: { recipientEmail: EMAIL, recipientPhone: PHONE } });
        const rows = await audits(LINK_AUDIT, linkId);
        expect(rows).toHaveLength(attempt);
        expect(rows[0]!.userId).toBe(A().memberUserId);
        expect(JSON.stringify(rows)).not.toContain(EMAIL);
        expect(JSON.stringify(rows)).not.toContain(PHONE);
      }
      expect(await prisma.stepUpChallenge.count({ where: { initiatedByUserId: A().memberUserId } })).toBe(0);
    });

    it("a viewer is refused and another workspace receives 404, without contact disclosure", async () => {
      const before = (await audits(LINK_AUDIT, linkId)).length;
      const viewer = await post(linkUrl(linkId), A().viewerToken);
      expect(viewer.statusCode, viewer.body).toBe(403);
      expect(code(viewer)).toBe("FORBIDDEN");
      const foreign = await post(linkUrl(linkId), B().ownerToken);
      expect(foreign.statusCode, foreign.body).toBe(404);
      for (const response of [viewer, foreign]) {
        expect(response.body).not.toContain(EMAIL);
        expect(response.body).not.toContain(PHONE);
      }
      expect(await audits(LINK_AUDIT, linkId)).toHaveLength(before);
    });

    it("does not reveal contact without authentication", async () => {
      const res = await h.app.inject({ method: "POST", url: linkUrl(linkId), payload: {} });
      expect(res.statusCode).toBe(401);
      expect(res.body).not.toContain(EMAIL);
    });
  });

  describe("intake record submitter contact", () => {
    it("an authorized member reads the submitter contact without MFA enrollment, with an audit row", async () => {
      const res = await post(submitterUrl(evidenceId), A().memberToken);
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json().submitterContact.submitterEmail).toBe(SUBMITTER);
      const rows = await audits(SUBMITTER_AUDIT, evidenceId);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.userId).toBe(A().memberUserId);
      expect(JSON.stringify(rows)).not.toContain(SUBMITTER);
      expect(await prisma.stepUpChallenge.count({ where: { initiatedByUserId: A().memberUserId } })).toBe(0);
    });

    it("a viewer and a foreign workspace cannot read submitter contact", async () => {
      const viewer = await post(submitterUrl(evidenceId), A().viewerToken);
      expect(viewer.statusCode, viewer.body).toBe(403);
      const foreign = await post(submitterUrl(evidenceId), B().ownerToken);
      expect(foreign.statusCode, foreign.body).toBe(404);
      expect(viewer.body).not.toContain(SUBMITTER);
      expect(foreign.body).not.toContain(SUBMITTER);
    });

    it("anonymous intake does not disclose stray legacy submitter contact", async () => {
      await prisma.workflowIntakeLink.update({ where: { id: linkId }, data: { intakeMode: "EXTERNAL_ANONYMOUS" } });
      try {
        const res = await post(submitterUrl(evidenceId), A().memberToken);
        expect(res.statusCode, res.body).toBe(200);
        expect(res.json().submitterContact).toEqual({ submitterEmail: null, submitterPhone: null });
      } finally {
        await prisma.workflowIntakeLink.update({ where: { id: linkId }, data: { intakeMode: "EXTERNAL_ONE_TIME" } });
      }
    });
  });
});
