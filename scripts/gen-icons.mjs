#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — PWA icon generator.
//
// Rasterizes the official brand mark (src/app/icon.svg — the
// red/white dot-matrix "E" lettermark on black) into the four
// PNG icons a PWA / Android TWA build needs:
//
//   public/icons/icon-192.png      regular, any-purpose
//   public/icons/icon-512.png      regular, any-purpose
//   public/icons/maskable-192.png  maskable: glyph at 80% scale,
//   public/icons/maskable-512.png  solid-black full bleed, safe-zone
//                                  padding (no rounded corners)
//
// Run:  bun scripts/gen-icons.mjs     (idempotent; uses sharp)
// ─────────────────────────────────────────────────────────────

import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'

const ROOT = path.resolve(import.meta.dirname, '..')
const ICON_SVG = path.join(ROOT, 'src', 'app', 'icon.svg')
const OUT_DIR = path.join(ROOT, 'public', 'icons')
const SIZES = [192, 512]

// The glyph geometry mirrored 1:1 from src/app/icon.svg (kept in sync
// manually — the maskable variant needs a full-bleed background and a
// 0.8-scale transform, which the source SVG does not encode).
const GLYPH_RECTS = [
  '  <rect x="14" y="12" width="7" height="7"/>',
  '  <rect x="14" y="22" width="7" height="7"/>',
  '  <rect x="14" y="32" width="7" height="7"/>',
  '  <rect x="14" y="42" width="7" height="7"/>',
  '  <rect x="24" y="12" width="7" height="7"/>',
  '  <rect x="34" y="12" width="7" height="7"/>',
  '  <rect x="44" y="12" width="7" height="7"/>',
  '  <rect x="24" y="27" width="7" height="7"/>',
  '  <rect x="34" y="27" width="7" height="7"/>',
  '  <rect x="24" y="42" width="7" height="7"/>',
  '  <rect x="34" y="42" width="7" height="7"/>',
  '  <rect x="44" y="42" width="7" height="7"/>',
]

/** Maskable variant: solid black full-bleed square (Android masks the
 *  corners itself), glyph scaled to 80% and centered → inside the
 *  40%-radius safe zone circle on every launcher shape. */
function maskableSvg() {
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">',
    '  <rect width="64" height="64" fill="#000000"/>',
    '  <g fill="#EFEFEF" transform="translate(6.4 6.4) scale(0.8)">',
    ...GLYPH_RECTS,
    '    <rect x="44" y="27" width="7" height="7" fill="#D71921"/>',
    '  </g>',
    '</svg>',
  ].join('\n')
}

async function rasterize(svgText, size, outFile) {
  // density (dpi) scales the 64-unit viewBox natively to ≥ target px so
  // sharp downsamples from a crisp source instead of upsampling a blurry
  // 64px raster.
  const density = Math.ceil((size / 64) * 72) + 72 // headroom for the resize
  await sharp(Buffer.from(svgText), { density })
    .resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png({ compressionLevel: 9 })
    .toFile(outFile)
  const meta = await sharp(outFile).metadata()
  console.log(`[gen-icons] ${path.relative(ROOT, outFile)} → ${meta.width}x${meta.height}`)
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true })
  const brandSvg = await readFile(ICON_SVG, 'utf8')
  const mask = maskableSvg()

  for (const size of SIZES) {
    // Regular "any" icons: the brand SVG rasterized directly
    // (rounded-corner black tile, red accent dot included).
    await rasterize(brandSvg, size, path.join(OUT_DIR, `icon-${size}.png`))
    // Maskable: safe-zone padded, full-bleed background.
    await rasterize(mask, size, path.join(OUT_DIR, `maskable-${size}.png`))
  }
  console.log('[gen-icons] done — 4 icons written to public/icons/')
}

main().catch((err) => {
  console.error('[gen-icons] FAILED', err)
  process.exit(1)
})
