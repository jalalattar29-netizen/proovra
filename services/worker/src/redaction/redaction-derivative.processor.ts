/**
 * PHASE 12B WAVE 2A — redaction-derivative render processor.
 *
 * Consumes the dedicated `redaction-derivative` BullMQ queue. The job payload
 * carries ONLY { derivativeId } — the processor reloads EVERY authoritative
 * fact from persistence (tenant, version state, regions, source binding) and
 * fails closed on any mismatch. It never trusts payload fields, never mutates
 * the original Evidence row/object, and completes exclusively through the ONE
 * worker-side writer (claim → READY/FAILED with stale-transition rejection).
 *
 * Shipping scope: IMAGE (sharp composite) + PDF (pdfjs rasterize → black-rect
 * composite → pdfkit reassemble = flattened DESTRUCTIVE raster, no recoverable
 * text). VIDEO/AUDIO are FUTURE_NOT_SHIPPING — the API refuses them before a
 * row exists; a row that still arrives here (tamper/legacy) FAILS safely.
 *
 * Queue conventions (mirror derived-assets.processor):
 *   - shared prisma from ./db.js (never a private client);
 *   - structural problems → mark FAILED + return (no BullMQ retry storm);
 *   - transient store errors → throw (BullMQ backoff);
 *   - bounded source read budget.
 */

import type { Job } from "bullmq";
import { createHash } from "node:crypto";
import {
  JOB_NAMES,
  QueuePayloadRejected,
  REDACTION_SOURCE_BYTE_BUDGET,
  decodeJobPayload,
  getWorkEntryOrThrow,
  regionToRenderRect,
  type RedactionDerivativeJobPayload,
} from "@proovra/shared";

import { prisma } from "../db.js";
import { artifactLockFor } from "../object-retention.js";
import { logger } from "../logger.js";
import { getObjectRange, putObjectBuffer } from "../storage.js";
import { isTransientStoreErrorMessage } from "./transient-store-error.js";
import {
  claimDerivativeForRender,
  derivedProductionRefusal,
  REDACTION_RENDER_LEASE_MS,
  releaseDerivativeClaim,
  markDerivativeFailedWorker,
  markDerivativeReadyWorker,
} from "./redaction-derivative-writer.js";

// PRO-W2C2-04 — ONE source budget, shared with the API's detection read and
// the project-open size check. A record above it is refused with a size
// reason; the digest check only ever compares the WHOLE object.
const SOURCE_READ_BUDGET_BYTES = REDACTION_SOURCE_BYTE_BUDGET;
const REDACTION_S3_PREFIX = "redactions";
export const REDACTION_RENDER_ENGINE = "redaction-render-v1";
export const PDF_RASTER_SCALE = 2;

type NormalizedRect = { x: number; y: number; width: number; height: number; page?: number };

// PHASE 12 POINT 4 PASS C2 — the payload shape has ONE definition
// (@proovra/shared); re-exported here for the existing local importers.
export type { RedactionDerivativeJobPayload };

const REGISTRY_ENTRY = getWorkEntryOrThrow(
  JOB_NAMES.RENDER_REDACTION_DERIVATIVE,
);
const EXPECT = {
  jobName: REGISTRY_ENTRY.workName,
  schemaVersion: REGISTRY_ENTRY.schemaVersion,
};

export async function processRedactionDerivativeJob(
  job: Job<RedactionDerivativeJobPayload>,
): Promise<void> {
  // PHASE 12 POINT 5 — validate the job NAME and the payload SCHEMA before any
  // database access. A job that landed on this queue under a different name, or
  // carrying an unrecognised schema version, is refused here rather than being
  // interpreted optimistically. `decoded.discardedAuthorityFields` names any
  // tenant/policy/storage field that arrived on the wire — it is logged and
  // then never read, because every one of those facts is reloaded below.
  if (job.name && job.name !== REGISTRY_ENTRY.workName) {
    logger.warn(
      { jobId: job.id, jobName: job.name },
      "redaction_derivative.job_name_mismatch",
    );
    return;
  }

  let derivativeId: string;
  try {
    const decoded = decodeJobPayload(EXPECT, job.data);
    derivativeId = decoded.commandId;
    if (decoded.discardedAuthorityFields.length > 0) {
      logger.warn(
        {
          jobId: job.id,
          derivativeId,
          discarded: decoded.discardedAuthorityFields,
        },
        "redaction_derivative.payload_authority_fields_discarded",
      );
    }
  } catch (err) {
    logger.warn(
      {
        jobId: job.id,
        code: err instanceof QueuePayloadRejected ? err.code : "malformed",
      },
      "redaction_derivative.payload_rejected",
    );
    return; // structurally invalid — nothing to fail against, and no mutation
  }

  // ── atomic claim: only ONE worker enters RENDERING; replays lose the race ──
  const claim = await claimDerivativeForRender(derivativeId);
  if (!claim.claimed) {
    logger.info({ derivativeId, reason: claim.reason }, "redaction_derivative.claim_skipped");
    return;
  }
  const { teamId, claimedAt } = claim;
  // WORKERS-05: every write below carries THIS claim, so a worker whose
  // lease was taken over can neither release, fail nor complete the render
  // of the worker that replaced it.
  const fail = (reason: string, preview?: string) =>
    markDerivativeFailedWorker({ derivativeId, teamId, failureReason: reason, errorPreview: preview, claimedAt });

  try {
    // ── reload ALL authoritative truth from persistence ────────────────────
    const derivative = await prisma.redactionDerivative.findUnique({
      where: { id: derivativeId },
      select: {
        id: true,
        teamId: true,
        versionId: true,
        version: {
          select: {
            id: true,
            teamId: true,
            state: true,
            project: {
              select: { id: true, teamId: true, artifactKind: true, evidenceId: true },
            },
          },
        },
      },
    });
    if (!derivative || !derivative.version) {
      await fail("derivative_missing");
      return;
    }
    const version = derivative.version;
    // Tenant coherence — every row must agree on the workspace.
    if (
      derivative.teamId !== teamId ||
      version.teamId !== teamId ||
      version.project.teamId !== teamId
    ) {
      await fail("tenant_mismatch");
      return;
    }
    if (version.state !== "APPROVED" && version.state !== "PUBLISHED") {
      await fail("version_not_approved");
      return;
    }
    const artifactKind = version.project.artifactKind;
    if (artifactKind !== "IMAGE" && artifactKind !== "PDF") {
      await fail("unsupported_media");
      return;
    }

    // Approved regions — the authoritative WHAT-to-redact.
    const regions = await prisma.redactionRegion.findMany({
      where: { versionId: version.id, teamId },
      select: { kind: true, geometry: true },
    });
    // PRO-R3-03 — a "redacted copy" with nothing masked is not one.
    if (regions.length === 0) {
      await fail("no_regions");
      return;
    }
    // PRO-R3-01 — the ONE decoder the API validated these regions with
    // (PDF_PAGE_RECT pageIndex -> 1-based page, text ranges by their box).
    const rects: NormalizedRect[] = [];
    for (const r of regions) {
      const decoded = regionToRenderRect(r.kind, r.geometry, artifactKind);
      if (!decoded.ok) {
        await fail(decoded.reason);
        return;
      }
      rects.push(decoded.rect);
    }
    if (artifactKind === "PDF" && rects.some((r) => r.page === undefined)) {
      // Page identity is REQUIRED for page-aware PDF redaction — fail closed
      // rather than guess a page and ship an unredacted region.
      await fail("region_page_missing");
      return;
    }

    // Source binding — the immutable original object.
    const evidence = await prisma.evidence.findFirst({
      where: { id: version.project.evidenceId, teamId },
      select: { storageBucket: true, storageKey: true, fileSha256: true, sizeBytes: true },
    });
    if (!evidence?.storageBucket || !evidence.storageKey) {
      await fail("source_object_missing");
      return;
    }
    if (evidence.sizeBytes !== null && evidence.sizeBytes !== undefined && Number(evidence.sizeBytes) > SOURCE_READ_BUDGET_BYTES) {
      await fail("source_too_large");
      return;
    }
    // WORKERS-11 — a record that has left service (trashed, destruction-bound,
    // destroyed) gains no new derived bytes: refused before its original is
    // read, again before the output is stored, and again at the READY write.
    const refusedBeforeRender = await derivedProductionRefusal(version.project.evidenceId);
    if (refusedBeforeRender) {
      await fail(refusedBeforeRender);
      return;
    }

    // ── fetch + verify the source (transient store errors THROW for retry) ─
    const source = await getObjectRange({
      bucket: evidence.storageBucket,
      key: evidence.storageKey,
      range: `bytes=0-${SOURCE_READ_BUDGET_BYTES - 1}`,
    });
    if (!source || source.length === 0) {
      await fail("source_object_empty");
      return;
    }
    if (source.length >= SOURCE_READ_BUDGET_BYTES) {
      // The read reached the budget: the object may be larger than what was
      // read, so it is a size refusal, never a digest one.
      await fail("source_too_large");
      return;
    }
    if (evidence.fileSha256) {
      const digest = createHash("sha256").update(source).digest("hex");
      if (digest !== evidence.fileSha256.toLowerCase()) {
        await fail("source_digest_mismatch");
        return;
      }
    }

    // ── render ─────────────────────────────────────────────────────────────
    let output: Buffer;
    let contentType: string;
    let extension: string;
    if (artifactKind === "IMAGE") {
      output = await renderRedactedImage(source, rects);
      contentType = "image/png";
      extension = "png";
    } else {
      const pdf = await renderRedactedPdfCounted(source, rects);
      // PRO-R3-03 — every region is burned or the copy is not produced: a
      // rectangle whose page does not exist (page 0, past the last page,
      // fractional) fails the render with a named reason.
      if (pdf.burned !== rects.length) {
        await fail("region_page_out_of_range");
        return;
      }
      output = pdf.output;
      contentType = "application/pdf";
      extension = "pdf";
    }
    if (!output || output.length === 0) {
      await fail("renderer_empty_output");
      return;
    }
    const outSha = createHash("sha256").update(output).digest("hex");
    // Hard immutability guard — the derivative NEVER equals the original bytes
    // (a silent copy would advertise an unredacted file as redacted).
    if (rects.length > 0 && outSha === createHash("sha256").update(source).digest("hex")) {
      await fail("renderer_identity_output");
      return;
    }

    // ── store to a DISTINCT prefix (never the original key) ───────────────
    const refusedBeforeStore = await derivedProductionRefusal(version.project.evidenceId);
    if (refusedBeforeStore) {
      await fail(refusedBeforeStore);
      return;
    }
    const outKey = `${REDACTION_S3_PREFIX}/${teamId}/${version.id}/${outSha.slice(0, 16)}.${extension}`;
    await putObjectBuffer({
      lock: await artifactLockFor(version.project.evidenceId),
      bucket: evidence.storageBucket,
      key: outKey,
      body: output,
      contentType,
    });

    // ── ONE completion writer (stale/replayed transitions rejected) ────────
    const done = await markDerivativeReadyWorker({
      derivativeId,
      teamId,
      storageBucket: evidence.storageBucket,
      storageKey: outKey,
      byteSize: output.length,
      fileSha256: outSha,
      contentType,
      renderEngine: REDACTION_RENDER_ENGINE,
      claimedAt,
    });
    if (!done.ok) {
      logger.warn({ derivativeId, reason: done.reason }, "redaction_derivative.ready_rejected");
      // The record left service mid-render: the row is settled FAILED with
      // that reason rather than left RENDERING for the lease reconciler.
      // PRO-R3-09 — the object already stored is recorded on the FAILED row,
      // so the destruction executor (which enumerates derivative objects by
      // row pointer) finds it rather than leaving an orphan.
      if (done.reason.startsWith("evidence_ineligible:")) {
        await markDerivativeFailedWorker({
          derivativeId,
          teamId,
          failureReason: done.reason,
          claimedAt,
          storedObject: { bucket: evidence.storageBucket, key: outKey },
        });
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // Transient storage/connectivity problems → throw for BullMQ retry;
    // everything else fails closed against the row.
    if (isTransientStoreErrorMessage(msg)) {
      // ET-Q-04 — give the claim back first, or the retry finds RENDERING,
      // loses the claim and completes as a no-op, stranding the row.
      await releaseDerivativeClaim(derivativeId, claimedAt);
      throw err;
    }
    await fail("renderer_failed", msg.slice(0, 300));
  }
}

// ── IMAGE — sharp composite of opaque rects over normalized geometry ─────────
async function renderRedactedImage(source: Buffer, rects: NormalizedRect[]): Promise<Buffer> {
  const sharp = (await import("sharp")).default;
  const img = sharp(source, { failOn: "none" }).rotate(); // honour EXIF orientation
  const meta = await img.metadata();
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  if (!width || !height) throw new Error("image_dimensions_unreadable");
  const boxes = rects
    .map((r) => {
      const x = Math.max(0, Math.floor(r.x * width));
      const y = Math.max(0, Math.floor(r.y * height));
      const w = Math.min(width - x, Math.max(1, Math.ceil(r.width * width)));
      const h = Math.min(height - y, Math.max(1, Math.ceil(r.height * height)));
      return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="black"/>`;
    })
    .join("");
  const overlay = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${boxes}</svg>`,
  );
  // Flattened PNG output — pixels are destroyed, not overlaid metadata.
  return img.composite([{ input: overlay, top: 0, left: 0 }]).png().toBuffer();
}

// ── PDF — rasterize each page, burn rects, reassemble (flattened raster) ─────
export async function renderRedactedPdf(source: Buffer, rects: NormalizedRect[]): Promise<Buffer> {
  return (await renderRedactedPdfCounted(source, rects)).output;
}

export type PdfRasterCanvasModule = {
  createCanvas: (w: number, h: number) => {
    getContext: (t: "2d") => {
      fillStyle: string;
      fillRect: (x: number, y: number, w: number, h: number) => void;
    } & Record<string, unknown>;
    toBuffer: (mime?: string) => Buffer;
  };
  DOMMatrix?: typeof globalThis.DOMMatrix;
  ImageData?: typeof globalThis.ImageData;
  Path2D?: typeof globalThis.Path2D;
};

/**
 * The ONE canvas the worker rasterises PDF pages onto (the redacted copy and,
 * PRO-R3-04, the editor's page preview), with the globals PDF.js needs.
 */
export async function loadPdfRasterCanvas(): Promise<PdfRasterCanvasModule> {
  const canvasModule = (await import("@napi-rs/canvas")) as unknown as PdfRasterCanvasModule;
  if (canvasModule.DOMMatrix && !globalThis.DOMMatrix) globalThis.DOMMatrix = canvasModule.DOMMatrix;
  if (canvasModule.ImageData && !globalThis.ImageData) globalThis.ImageData = canvasModule.ImageData;
  if (canvasModule.Path2D && !globalThis.Path2D) globalThis.Path2D = canvasModule.Path2D;
  return canvasModule;
}

/** The PDF render, with the number of rectangles actually burned (PRO-R3-03). */
export async function renderRedactedPdfCounted(
  source: Buffer,
  rects: NormalizedRect[],
): Promise<{ output: Buffer; burned: number }> {
  let burned = 0;
  const canvasModule = await loadPdfRasterCanvas();

  // The worker's one PDF.js build (see pdf/pdfjs-runtime.ts).
  const { closePdf, openPdf } = await import("../pdf/pdfjs-runtime.js");
  const pdf = await openPdf(source, { disableFontFace: true });

  const { default: PDFDocument } = (await import("pdfkit")) as unknown as {
    default: new (o: Record<string, unknown>) => {
      addPage: (o: Record<string, unknown>) => unknown;
      image: (b: Buffer, x: number, y: number, o: Record<string, unknown>) => unknown;
      end: () => void;
      on: (ev: string, cb: (c?: Buffer) => void) => void;
    };
  };
  const doc = new PDFDocument({ autoFirstPage: false, compress: true });
  const chunks: Buffer[] = [];
  const finished = new Promise<Buffer>((resolveDone, rejectDone) => {
    doc.on("data", (c) => c && chunks.push(c));
    doc.on("end", () => resolveDone(Buffer.concat(chunks)));
    doc.on("error", () => rejectDone(new Error("pdf_assembly_failed")));
  });

  try {
    for (let pageNo = 1; pageNo <= pdf.numPages; pageNo++) {
      const page = await pdf.getPage(pageNo);
      const viewport = page.getViewport({ scale: PDF_RASTER_SCALE });
      const w = Math.max(1, Math.floor(viewport.width));
      const h = Math.max(1, Math.floor(viewport.height));
      const canvas = canvasModule.createCanvas(w, h);
      const ctx = canvas.getContext("2d");
      await page.render({ canvasContext: ctx, viewport }).promise;
      // Burn this page's rects INTO the raster (destructive; the text layer is
      // gone because the output is a flattened image-only PDF).
      for (const r of rects) {
        if (r.page !== pageNo) continue;
        burned += 1;
        ctx.fillStyle = "black";
        ctx.fillRect(
          Math.max(0, Math.floor(r.x * w)),
          Math.max(0, Math.floor(r.y * h)),
          Math.max(1, Math.ceil(r.width * w)),
          Math.max(1, Math.ceil(r.height * h)),
        );
      }
      const png = canvas.toBuffer("image/png");
      // Point-size page matching the raster scale back to PDF units.
      doc.addPage({ size: [w / PDF_RASTER_SCALE, h / PDF_RASTER_SCALE], margin: 0 });
      doc.image(png, 0, 0, { width: w / PDF_RASTER_SCALE, height: h / PDF_RASTER_SCALE });
    }
  } finally {
    // The loading task owns the teardown (closePdf); the document is released on failure too.
    await closePdf(pdf);
  }
  doc.end();
  return { output: await finished, burned };
}

// ── stranded-QUEUED reconciler (interval + cron-lock; registered in index) ───
export async function reconcileStrandedRedactionDerivatives(input: {
  olderThanMs?: number;
  batchSize?: number;
  enqueue: (payload: RedactionDerivativeJobPayload) => Promise<{ enqueued: boolean }>;
}): Promise<{ scanned: number; reenqueued: number }> {
  const cutoff = new Date(Date.now() - (input.olderThanMs ?? 5 * 60_000));
  // ET-Q-04 — stranded QUEUED rows AND RENDERING rows whose lease expired
  // (a crashed holder); the claim takes the latter over.
  const leaseExpired = new Date(Date.now() - REDACTION_RENDER_LEASE_MS);
  const stranded = await prisma.redactionDerivative.findMany({
    where: {
      OR: [
        { state: "QUEUED", updatedAt: { lt: cutoff } },
        { state: "RENDERING", renderStartedAt: { lt: leaseExpired } },
      ],
    },
    select: { id: true },
    take: Math.min(input.batchSize ?? 100, 500),
    orderBy: { updatedAt: "asc" },
  });
  let reenqueued = 0;
  for (const row of stranded) {
    const res = await input.enqueue({ derivativeId: row.id });
    if (res.enqueued) reenqueued++;
  }
  if (stranded.length > 0) {
    logger.info({ scanned: stranded.length, reenqueued }, "redaction_derivative.reconciled");
  }
  return { scanned: stranded.length, reenqueued };
}
