/**
 * A package entry keeps the contributor's file name in any script. An Arabic
 * name used to be stripped to nothing (only a-z and 0-9 survived) and fell back
 * to "evidence", so the ZIP no longer said which file was which.
 */
import { describe, expect, it } from "vitest";

import { buildEvidencePackageFileName } from "../src/verification-package.js";

const part = (originalFileName: string, fileOrder: number) =>
  buildEvidencePackageFileName({
    originalFileName,
    mimeType: "image/png",
    uploadedAtUtc: "2026-12-04T03:00:00.000Z",
    partIndex: fileOrder - 1,
    totalParts: 3,
    fileOrder,
  });

describe("package entry names in any script", () => {
  it("an Arabic name is kept, hamza and Arabic-Indic digits included", () => {
    expect(part("تقرير الحادث ١.png", 1)).toMatch(/^1-تقرير-الحادث-١-/);
    expect(part("receipt-إيصال-2026.png", 2)).toMatch(/^2-receipt-إيصال-2026-/);
  });

  it("Latin accents are still folded, as before", () => {
    expect(part("Café photo.png", 3)).toMatch(/^3-cafe-photo-/);
    expect(part("Café photo.png", 3)).toMatch(/^3-cafe-photo-/);
  });

  it("two same-name parts stay distinct by their order prefix", () => {
    const a = part("صورة.png", 1);
    const b = part("صورة.png", 2);
    expect(a).not.toBe(b);
    expect(a).toMatch(/^1-صورة-/);
    expect(b).toMatch(/^2-صورة-/);
  });

  it("a name with nothing nameable still falls back, and a long name is cut by whole characters", () => {
    expect(part("....png", 1)).toMatch(/^1-evidence-/);
    const long = buildEvidencePackageFileName({
      originalFileName: "\u{1F600}".repeat(5) + "ص".repeat(200) + ".png",
      mimeType: "image/png",
      totalParts: 1,
      fileOrder: 1,
    });
    expect(long).not.toMatch(/[\uD800-\uDFFF]/u);
    expect(long.startsWith("ص".repeat(120))).toBe(true);
  });
});
