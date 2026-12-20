// ─────────────────────────────────────────────────────────────
// THEME ENGINE GENERATOR — one-shot build script.
// 1. Tokenizes hardcoded colors in globals.css (glass surfaces,
//    ink alphas, neutrals, blue tints → color-mix accent)
// 2. Appends 42 REAL html[data-theme='<id>'] token blocks so
//    applyTheme() finally cascades through the whole app.
// Run: bun run scripts/gen-themes.ts   (writes globals.css)
// ─────────────────────────────────────────────────────────────
import { THEMES, type ThemeDef } from '../src/lib/themes'

const CSS_PATH = new URL('../src/app/globals.css', import.meta.url).pathname

// ── color math ───────────────────────────────────────────────
type Rgb = { r: number; g: number; b: number }
function hexToRgb(hex: string): Rgb {
  const h = hex.replace('#', '')
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h
  return {
    r: parseInt(full.slice(0, 2), 16),
    g: parseInt(full.slice(2, 4), 16),
    b: parseInt(full.slice(4, 6), 16),
  }
}
function clamp(n: number) { return Math.max(0, Math.min(255, Math.round(n))) }
function rgbaStr(c: Rgb, a: number) { return `rgba(${clamp(c.r)}, ${clamp(c.g)}, ${clamp(c.b)}, ${a})` }
function hexStr(c: Rgb) { return '#' + [c.r, c.g, c.b].map((x) => clamp(x).toString(16).padStart(2, '0')).join('') }
/** a over b at alpha */
function mix(a: Rgb, b: Rgb, alpha: number): Rgb {
  return {
    r: a.r * alpha + b.r * (1 - alpha),
    g: a.g * alpha + b.g * (1 - alpha),
    b: a.b * alpha + b.b * (1 - alpha),
  }
}
function darken(hex: string, amt: number): Rgb {
  const c = hexToRgb(hex)
  return { r: c.r * (1 - amt), g: c.g * (1 - amt), b: c.b * (1 - amt) }
}
function relLuminance(c: Rgb): number {
  const f = (v: number) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b)
}
function contrast(a: Rgb, b: Rgb): number {
  const la = relLuminance(a), lb = relLuminance(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

// ── PART A: tokenize globals.css ─────────────────────────────
let css = (await Bun.file(CSS_PATH).text()) as string
const original = css

function lineIsBorderCtx(line: string): boolean {
  return /(^|[^-a-z])(border|outline|box-shadow)/i.test(line) && !/background/i.test(line)
}

const lines = css.split('\n')
// SKIP the :root block (first ~90 lines) — tokenizing the root's own
// definitions would create self-referential circular tokens.
const rootEnd = lines.findIndex((l, i) => i > 3 && l === '}')
const outLines: string[] = [...lines.slice(0, rootEnd + 1)]
for (const line of lines.slice(rootEnd + 1)) {
  let l = line
  const borderCtx = lineIsBorderCtx(l)

  // ── white-alpha → glass tokens ──
  l = l.replace(/rgba\(255, 255, 255, (0\.\d+)\)/g, (_m, aStr) => {
    const a = parseFloat(aStr)
    if (borderCtx) {
      if (a <= 0.3) return 'var(--edge-soft)'
      if (a <= 0.5) return 'var(--edge)'
      return 'var(--panel-border)'
    }
    if (/box-shadow/i.test(l) && a >= 0.6) return 'var(--edge-bright)'
    if (a <= 0.35) return 'var(--nav-bg)'
    if (a <= 0.55) return 'var(--field)'
    if (a <= 0.78) return 'var(--card)'
    return 'var(--card-strong)'
  })

  // ── ink-alpha (24,35,47) → semantic tokens ──
  l = l.replace(/rgba\(24, 35, 47, (0\.\d+)\)/g, (_m, aStr) => {
    const a = parseFloat(aStr)
    if (a >= 0.9) return 'var(--ink-chip)'
    if (a >= 0.25) return _m // shadows — fine in both modes
    if (a <= 0.055) return 'var(--hover)'
    if (a <= 0.085) return 'var(--divider)'
    if (a <= 0.13) return 'var(--divider-strong)'
    return 'var(--scroll)'
  })

  // ── blue tints → color-mix on the theme accent ──
  l = l.replace(/rgba\(0, 120, 252, (0\.\d+)\)/g, (_m, aStr) => {
    const pct = Math.round(parseFloat(aStr) * 100)
    return `color-mix(in srgb, var(--blue) ${pct}%, transparent)`
  })

  // ── scrim ──
  l = l.replace(/rgba\(21, 34, 54, 0\.16\)/g, 'var(--scrim)')

  // ── neutral hexes ──
  l = l.replace(/background:\s*#a9c6e8;/g, 'background: var(--backdrop);')
  l = l.replace(/background:\s*#c3cedd;/g, 'background: var(--track-off);')
  l = l.replace(/background:\s*#b9c6d6;/g, 'background: var(--track-off);')
  l = l.replace(/background:\s*#e7eef7;/g, 'background: var(--track);')
  l = l.replace(/background:\s*#223047;/g, 'background: var(--ink-chip);')
  l = l.replace(/color:\s*#46536a;/g, 'color: var(--body);')
  l = l.replace(/color:\s*#6fd7a8;/g, 'color: var(--green-bright);')
  l = l.replace(/color:\s*#fff;/g, 'color: var(--on-accent);')

  outLines.push(l)
}
css = outLines.join('\n')

// wallpaper dimming hook for dark themes
css = css.replace(
  /\.ucxp-wallpaper img \{([\s\S]*?)\}/,
  (m) => m.replace('}', '  filter: var(--wallpaper-filter, none);\n}'),
)

// ── base tokens added into :root ─────────────────────────────
const baseTokens = `  /* ── semantic base (THEME ENGINE defaults = SILK light) ── */
  --backdrop: #a9c6e8;
  --solid: #ffffff;
  --scrim: rgba(21, 34, 54, 0.16);
  --edge-soft: rgba(24, 35, 47, 0.05);
  --edge: rgba(24, 35, 47, 0.08);
  --edge-bright: rgba(255, 255, 255, 0.7);
  --hover: rgba(24, 35, 47, 0.06);
  --scroll: rgba(24, 35, 47, 0.18);
  --divider-strong: rgba(24, 35, 47, 0.12);
  --on-accent: #ffffff;
  --green-bright: #2fae7d;
  --ink-chip: #223047;`
if (!css.includes('--backdrop: #a9c6e8')) {
  css = css.replace('  --radius-panel: 24px;', baseTokens + '\n\n  --radius-panel: 24px;')
}

// ── PART B: 42 real [data-theme] blocks ──────────────────────
function themeBlock(t: ThemeDef): string {
  const bg = hexToRgb(t.swatch[0])
  const fg = hexToRgb(t.swatch[1])
  const surface = hexToRgb(t.swatch[2])
  const accent = hexToRgb(t.accent)
  const dark = t.mode === 'dark'
  const accentPress = darken(t.accent, 0.12)
  const onAccent = contrast(accent, hexToRgb('#ffffff')) >= 3.2 ? '#ffffff' : '#0d1016'
  const inkChip = mix(fg, bg, 0.12)

  const L: string[] = []
  L.push(`html[data-theme='${t.id}'] {`)
  L.push(`  color-scheme: ${t.mode};`)
  // text
  L.push(`  --ink: ${t.swatch[1]};`)
  L.push(`  --body: ${rgbaStr(fg, dark ? 0.88 : 0.85)};`)
  L.push(`  --muted: ${rgbaStr(fg, dark ? 0.62 : 0.6)};`)
  L.push(`  --faint: ${rgbaStr(fg, dark ? 0.45 : 0.42)};`)
  // accent
  L.push(`  --blue: ${t.accent};`)
  L.push(`  --blue-press: ${hexStr(accentPress)};`)
  L.push(`  --on-accent: ${onAccent};`)
  // semantic
  L.push(`  --green: ${dark ? '#2fc98d' : '#1f8a5f'};`)
  L.push(`  --red: ${dark ? '#ff5c68' : '#e44854'};`)
  L.push(`  --green-bright: ${dark ? '#43e0a8' : '#25a675'};`)
  // surfaces
  L.push(`  --panel: ${rgbaStr(surface, 0.82)};`)
  L.push(`  --panel-border: ${rgbaStr(fg, 0.14)};`)
  L.push(`  --card: ${rgbaStr(surface, 0.72)};`)
  L.push(`  --card-strong: ${rgbaStr(surface, dark ? 0.95 : 0.94)};`)
  L.push(`  --nav-bg: ${rgbaStr(surface, 0.38)};`)
  L.push(`  --field: ${rgbaStr(surface, 0.55)};`)
  L.push(`  --solid: ${hexStr(mix(surface, bg, 0.96))};`)
  L.push(`  --ink-chip: ${hexStr(inkChip)};`)
  // bubbles + tiles + tracks
  L.push(`  --bubble-out: ${dark ? rgbaStr(accent, 0.3) : rgbaStr(mix(accent, hexToRgb('#ffffff'), 0.26), 1)};`)
  L.push(`  --bubble-in: ${rgbaStr(surface, 0.94)};`)
  L.push(`  --tile: ${rgbaStr(fg, 0.12)};`)
  L.push(`  --track: ${rgbaStr(fg, 0.1)};`)
  L.push(`  --track-off: ${rgbaStr(fg, 0.18)};`)
  // lines & interactions
  L.push(`  --divider: ${rgbaStr(fg, 0.1)};`)
  L.push(`  --divider-strong: ${rgbaStr(fg, 0.18)};`)
  L.push(`  --edge-soft: ${rgbaStr(fg, dark ? 0.06 : 0.07)};`)
  L.push(`  --edge: ${rgbaStr(fg, dark ? 0.12 : 0.13)};`)
  L.push(`  --edge-bright: ${dark ? rgbaStr(fg, 0.26) : 'rgba(255, 255, 255, 0.7)'};`)
  L.push(`  --hover: ${rgbaStr(fg, dark ? 0.07 : 0.06)};`)
  L.push(`  --scroll: ${rgbaStr(fg, 0.22)};`)
  // backdrop / scrim / wallpaper
  L.push(`  --backdrop: ${t.swatch[0]};`)
  L.push(`  --scrim: ${dark ? rgbaStr(bg, 0.72) : rgbaStr(mix(bg, hexToRgb('#0d1a2c'), 0.5), 0.22)};`)
  L.push(`  --wallpaper-filter: ${dark ? 'brightness(0.45) saturate(0.75)' : 'none'};`)
  // shadows
  if (dark) {
    L.push('  --shadow-card: 0 8px 28px rgba(0, 0, 0, 0.5);')
    L.push('  --shadow-float: 0 16px 44px rgba(0, 0, 0, 0.6);')
    L.push('  --shadow-modal: 0 24px 64px rgba(0, 0, 0, 0.75);')
  } else {
    L.push('  --shadow-card: 0 8px 28px rgba(24, 46, 82, 0.12);')
    L.push('  --shadow-float: 0 16px 44px rgba(24, 46, 82, 0.18);')
    L.push('  --shadow-modal: 0 24px 64px rgba(15, 33, 63, 0.25);')
  }
  L.push('}')
  return L.join('\n')
}

const blocks = THEMES.filter((t) => t.id !== 'silk') // silk = :root defaults
  .map(themeBlock)
  .join('\n\n')

const engineSection = `
/* ═════════════════════════════════════════════════════════════
   THEME ENGINE — real html[data-theme] token blocks (42 skins).
   Generated by scripts/gen-themes.ts from src/lib/themes.ts.
   Every surface in the app reads these tokens, so applyTheme()
   finally cascades live. SILK (default) = :root values above.
   ═════════════════════════════════════════════════════════════ */

${blocks}
`

// replace any previous engine section if re-run
css = css.replace(/\n\/\* ═+ \n   THEME ENGINE[\s\S]*$/, '\n')
css = css.trimEnd() + '\n' + engineSection

await Bun.write(CSS_PATH, css)
console.log('WROTE', CSS_PATH)
console.log('lines before:', original.split('\n').length, '→ after:', css.split('\n').length)
console.log('data-theme blocks:', (css.match(/html\[data-theme=/g) || []).length)
console.log('remaining white-alpha hardcodes:', (css.match(/rgba\(255, 255, 255/g) || []).length, '(root defs + gradients ok)')
