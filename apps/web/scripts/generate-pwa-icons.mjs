#!/usr/bin/env node
/**
 * Generate the PWA icon set from the canonical brand mark
 * (public/assets/branding/proovra-mark.png) — UC-LCH-004.
 *
 *   public/icons/icon-192.png            purpose "any"      (mark at 84% on white)
 *   public/icons/icon-512.png            purpose "any"
 *   public/icons/icon-maskable-192.png   purpose "maskable" (mark inside the 80% safe zone)
 *   public/icons/icon-maskable-512.png   purpose "maskable"
 *
 * Deterministic: same input → same bytes (no timestamps in the PNGs). The
 * outputs are committed; re-run after the brand mark changes:
 *   node apps/web/scripts/generate-pwa-icons.mjs
 */
import { mkdirSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = join(WEB, "public/assets/branding/proovra-mark.png");
const OUT = join(WEB, "public/icons");
const BACKGROUND = { r: 255, g: 255, b: 255, alpha: 1 };

async function icon(size, markFraction, file) {
  const inner = Math.round(size * markFraction);
  const mark = await sharp(SOURCE)
    .resize(inner, inner, { fit: "contain", background: { r: 255, g: 255, b: 255, alpha: 0 } })
    .png()
    .toBuffer();
  await sharp({ create: { width: size, height: size, channels: 4, background: BACKGROUND } })
    .composite([{ input: mark, gravity: "center" }])
    .png({ compressionLevel: 9 })
    .withMetadata({})
    .toFile(join(OUT, file));
}

mkdirSync(OUT, { recursive: true });
await icon(192, 0.84, "icon-192.png");
await icon(512, 0.84, "icon-512.png");
// Maskable: the platform may crop to a circle of 80% diameter; keep the mark
// well inside it.
await icon(192, 0.6, "icon-maskable-192.png");
await icon(512, 0.6, "icon-maskable-512.png");
// Chrome compares manifest icon URLs; new pixels need a new URL. Keep the
// legacy files for existing consumers, and publish content-addressed copies.
const manifestPath = join(WEB, "public/manifest.webmanifest");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
for (const entry of manifest.icons) {
  const size = entry.sizes === "192x192" ? 192 : entry.sizes === "512x512" ? 512 : null;
  if (!size) throw new Error("Unexpected PWA icon size: " + entry.sizes);
  const maskable = entry.purpose.split(" ").includes("maskable");
  const stem = `icon-${maskable ? "maskable-" : ""}${size}`;
  const legacy = join(OUT, `${stem}.png`);
  const digest = createHash("sha256").update(readFileSync(legacy)).digest("hex").slice(0, 12);
  const name = `${stem}.${digest}.png`;
  copyFileSync(legacy, join(OUT, name));
  entry.src = `/icons/${name}`;
}
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
console.log("PWA icons and versioned manifest written to", OUT);
