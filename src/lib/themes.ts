// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER BY KAYAN ERKAMA — 40-skin theme registry.
// Each id maps 1:1 to an html[data-theme='<id>'] token block in
// src/app/globals.css. applyTheme() flips the attribute + the
// light/dark base class so every --erk-* token cascades live.
// --erk-red stays #D71921 everywhere (stable semantic error
// color); `accent` is the picker swatch / optional
// --erk-accent-override per skin.
// ─────────────────────────────────────────────────────────────

export interface ThemeDef {
  id: string
  /** Display name, uppercase NDot style, e.g. 'UCXP BLACK'. */
  name: string
  mode: 'light' | 'dark'
  group: 'OLED CORE' | 'AMOLED COLOR' | 'PAPER' | 'SPECIAL'
  /** Hex swatch for the picker. */
  accent: string
  /** [bg, fg, surface] hex trio for preview chips. */
  swatch: [string, string, string]
  /** One-line uppercase description ≤ 34 chars, ndot style. */
  blurb: string
  /** NOTHING GLASS KILL-SWITCH — themes flagged true disable every
   *  liquid-glass surface (backdrop blur, translucency) and render
   *  flat, bordered panels instead. The first OS theme is the flagship. */
  noGlass?: boolean
}

export const DEFAULT_THEME_ID = 'silk'

/** SITE DEFAULT — the FIRST OS theme, back by owner directive 2026-12-31:
 *  every page EXCEPT the messenger itself defaults to NOTHING OS
 *  (flat monochrome, NO liquid glass) unless the user picks a theme
 *  there. The messenger keeps the user's own skin; choosing NOTHING OS
 *  in the messenger picker is opt-in ("unless user does it"). */
export const SITE_DEFAULT_THEME_ID = 'nothing-os'

export const GROUP_ORDER = ['OLED CORE', 'AMOLED COLOR', 'PAPER', 'SPECIAL'] as const

export const THEMES: ThemeDef[] = [
  // ── THE FIRST OS THEME — back as its own skin (owner directive) ──
  {
    id: 'nothing-os',
    name: 'NOTHING OS',
    mode: 'dark',
    group: 'OLED CORE',
    accent: '#D71921',
    swatch: ['#000000', '#FFFFFF', '#111111'],
    blurb: 'THE FIRST OS THEME. NO GLASS.',
    noGlass: true,
  },
  // ── OLED CORE (11) — SILK NIGHT leads: the owner's design, after dark ──
  {
    id: 'silk-night',
    name: 'SILK NIGHT',
    mode: 'dark',
    group: 'OLED CORE',
    accent: '#5C9DFF',
    swatch: ['#060B14', '#DFE9F7', '#0D1524'],
    blurb: 'DEEP NAVY SILK LUMINOUS GLASS',
  },
  {
    id: 'ucxp-black',
    name: 'UCXP BLACK',
    mode: 'dark',
    group: 'OLED CORE',
    accent: '#D71921',
    // [bg, fg, surface] — mirrors the html[data-theme='ucxp-black'] token block.
    swatch: ['#000000', '#F2F2F7', '#1C1C1E'],
    blurb: 'PURE OLED BLACK REFERENCE',
  },
  {
    id: 'charcoal',
    name: 'CHARCOAL',
    mode: 'dark',
    group: 'OLED CORE',
    accent: '#D71921',
    swatch: ['#0A0A0A', '#E6E6E6', '#121212'],
    blurb: 'SOFT CHARCOAL SURFACES',
  },
  {
    id: 'carbon',
    name: 'CARBON',
    mode: 'dark',
    group: 'OLED CORE',
    accent: '#D71921',
    swatch: ['#0C0B0A', '#E8E4DF', '#161616'],
    blurb: 'WARM CARBON WEAVE',
  },
  {
    id: 'ghost-dark',
    name: 'GHOST DARK',
    mode: 'dark',
    group: 'OLED CORE',
    accent: '#D71921',
    swatch: ['#050506', '#E9EAEE', '#0D0D10'],
    blurb: 'COOL NEAR-BLACK GHOST',
  },
  {
    id: 'red-core',
    name: 'RED CORE',
    mode: 'dark',
    group: 'OLED CORE',
    accent: '#D71921',
    swatch: ['#000000', '#EFE8E8', '#1A0D0E'],
    blurb: 'BLACK + RED-TINTED PANELS',
  },
  {
    id: 'ember',
    name: 'EMBER',
    mode: 'dark',
    group: 'OLED CORE',
    accent: '#FF7847',
    swatch: ['#0F0A08', '#F0E5DA', '#1A120D'],
    blurb: 'WARM EMBER GLOW DARK',
  },
  {
    id: 'midnight-ink',
    name: 'MIDNIGHT INK',
    mode: 'dark',
    group: 'OLED CORE',
    accent: '#D71921',
    swatch: ['#05060A', '#E6E9F2', '#0D1018'],
    blurb: 'DEEP NAVY-BLACK INK',
  },
  {
    id: 'forest-void',
    name: 'FOREST VOID',
    mode: 'dark',
    group: 'OLED CORE',
    accent: '#3ECF8E',
    swatch: ['#041008', '#E2EFE6', '#0B1C12'],
    blurb: 'GREEN-BLACK FOREST VOID',
  },
  {
    id: 'violet-void',
    name: 'VIOLET VOID',
    mode: 'dark',
    group: 'OLED CORE',
    accent: '#A78BFA',
    swatch: ['#0B0612', '#ECE6F8', '#171028'],
    blurb: 'VIOLET-BLACK VOID PANELS',
  },
  {
    id: 'slate-void',
    name: 'SLATE VOID',
    mode: 'dark',
    group: 'OLED CORE',
    accent: '#8AB4F8',
    swatch: ['#0A0D12', '#E8ECF2', '#131922'],
    blurb: 'STEEL-SLATE DARK VOID',
  },

  // ── AMOLED COLOR (10) ─────────────────────────────────────
  {
    id: 'matrix-green',
    name: 'MATRIX GREEN',
    mode: 'dark',
    group: 'AMOLED COLOR',
    accent: '#17C96F',
    swatch: ['#000000', '#17C96F', '#06140C'],
    blurb: 'TERMINAL GREEN ON OLED',
  },
  {
    id: 'amber-terminal',
    name: 'AMBER TERMINAL',
    mode: 'dark',
    group: 'AMOLED COLOR',
    accent: '#FFB454',
    swatch: ['#000000', '#FFB454', '#140D02'],
    blurb: 'AMBER PHOSPHOR TERMINAL',
  },
  {
    id: 'crimson-shell',
    name: 'CRIMSON SHELL',
    mode: 'dark',
    group: 'AMOLED COLOR',
    accent: '#FF5F56',
    swatch: ['#000000', '#F5E4E2', '#1A0B0A'],
    blurb: 'CRIMSON-TINTED DARK SHELL',
  },
  {
    id: 'coral-glow',
    name: 'CORAL GLOW',
    mode: 'dark',
    group: 'AMOLED COLOR',
    accent: '#FF7A5C',
    swatch: ['#060302', '#F2E6E0', '#170A06'],
    blurb: 'WARM CORAL GLOW DARK',
  },
  {
    id: 'rose-glass',
    name: 'ROSE GLASS',
    mode: 'dark',
    group: 'AMOLED COLOR',
    accent: '#FF6B9D',
    swatch: ['#000000', '#F7E9EF', '#170B12'],
    blurb: 'ROSE TINTED GLASS DARK',
  },
  {
    id: 'aqua-pulse',
    name: 'AQUA PULSE',
    mode: 'dark',
    group: 'AMOLED COLOR',
    accent: '#2DD4BF',
    swatch: ['#000000', '#E0F7F3', '#081714'],
    blurb: 'TEAL AQUA PULSE DARK',
  },
  {
    id: 'gold-leaf',
    name: 'GOLD LEAF',
    mode: 'dark',
    group: 'AMOLED COLOR',
    accent: '#D4A017',
    swatch: ['#000000', '#F5ECD8', '#171104'],
    blurb: 'GOLD LEAF ON BLACK',
  },
  {
    id: 'mint-oxide',
    name: 'MINT OXIDE',
    mode: 'dark',
    group: 'AMOLED COLOR',
    accent: '#6FCF9A',
    swatch: ['#020604', '#E4F0EA', '#0A1410'],
    blurb: 'OXIDIZED MINT MONOCHROME',
  },
  {
    id: 'rust',
    name: 'RUST',
    mode: 'dark',
    group: 'AMOLED COLOR',
    accent: '#C2612F',
    swatch: ['#060302', '#F0E6E0', '#150A05'],
    blurb: 'RUSTED IRON DARK',
  },
  {
    id: 'plasma-magenta',
    name: 'PLASMA MAGENTA',
    mode: 'dark',
    group: 'AMOLED COLOR',
    accent: '#E879F9',
    swatch: ['#000000', '#F7EAFB', '#170B1A'],
    blurb: 'PLASMA MAGENTA GLOW',
  },

  // ── PAPER (11) — SILK leads: the owner's Figma design language ──
  {
    id: 'silk',
    name: 'SILK',
    mode: 'light',
    group: 'PAPER',
    accent: '#2F7DF6',
    swatch: ['#F6F8FB', '#192333', '#FFFFFF'],
    blurb: 'PALE SILK GLASS · BLUE ACCENT',
  },
  {
    id: 'paper',
    name: 'PAPER',
    mode: 'light',
    group: 'PAPER',
    accent: '#D71921',
    swatch: ['#F1F0ED', '#161616', '#FFFFFF'],
    blurb: 'NOTHING OS PAPER WHITE',
  },
  {
    id: 'bone',
    name: 'BONE',
    mode: 'light',
    group: 'PAPER',
    accent: '#D71921',
    swatch: ['#F7F5F0', '#1A1915', '#FFFDF9'],
    blurb: 'WARM BONE WHITE PAPER',
  },
  {
    id: 'snow',
    name: 'SNOW',
    mode: 'light',
    group: 'PAPER',
    accent: '#D71921',
    swatch: ['#FBFBFB', '#0F0F0F', '#FFFFFF'],
    blurb: 'CLEAN SNOW WHITE',
  },
  {
    id: 'sand',
    name: 'SAND',
    mode: 'light',
    group: 'PAPER',
    accent: '#D71921',
    swatch: ['#EFE9DD', '#211C12', '#F8F4EC'],
    blurb: 'DESERT SAND PAPER',
  },
  {
    id: 'fog',
    name: 'FOG',
    mode: 'light',
    group: 'PAPER',
    accent: '#D71921',
    swatch: ['#E8EAED', '#17181C', '#F4F5F7'],
    blurb: 'SOFT FOG GRAY PAPER',
  },
  {
    id: 'clay-light',
    name: 'CLAY LIGHT',
    mode: 'light',
    group: 'PAPER',
    accent: '#B4552D',
    swatch: ['#EAE4DC', '#221A14', '#F6F1EB'],
    blurb: 'TERRACOTTA CLAY PAPER',
  },
  {
    id: 'grid-light',
    name: 'GRID LIGHT',
    mode: 'light',
    group: 'PAPER',
    accent: '#D71921',
    swatch: ['#FFFFFF', '#111111', '#FAFAFA'],
    blurb: 'WHITE + VISIBLE DOT GRID',
  },
  {
    id: 'inkwell-light',
    name: 'INKWELL LIGHT',
    mode: 'light',
    group: 'PAPER',
    accent: '#D71921',
    swatch: ['#F2F2F2', '#050505', '#FBFBFB'],
    blurb: 'HIGH-CONTRAST INK PAPER',
  },
  {
    id: 'redline-light',
    name: 'REDLINE LIGHT',
    mode: 'light',
    group: 'PAPER',
    accent: '#D71921',
    swatch: ['#FFFFFF', '#111111', '#FFFFFF'],
    blurb: 'WHITE + RED HAIRLINES',
  },
  {
    id: 'slate-paper',
    name: 'SLATE PAPER',
    mode: 'light',
    group: 'PAPER',
    accent: '#D71921',
    swatch: ['#EEF0F3', '#171A1F', '#F9FAFC'],
    blurb: 'COOL SLATE PAPER GRAY',
  },

  // ── SPECIAL (10) ──────────────────────────────────────────
  {
    id: 'nothing-red-inverse',
    name: 'NOTHING RED INV',
    mode: 'light',
    group: 'SPECIAL',
    accent: '#D71921',
    swatch: ['#FFFFFF', '#111111', '#FFFFFF'],
    blurb: 'INVERTED BRAND WHITE/RED',
  },
  {
    id: 'midnight-blue-paper',
    name: 'MIDNIGHT BLUE',
    mode: 'dark',
    group: 'SPECIAL',
    accent: '#7AA2F7',
    swatch: ['#0F1B2D', '#DFE8F5', '#16253C'],
    blurb: 'DARK NAVY PAPER NIGHT',
  },
  {
    id: 'terminal-contrast',
    name: 'TERMINAL CONTRAST',
    mode: 'dark',
    group: 'SPECIAL',
    accent: '#FFFFFF',
    swatch: ['#0D0D0D', '#FFFFFF', '#141414'],
    blurb: 'MAX-CONTRAST TERMINAL',
  },
  {
    id: 'duotone-red',
    name: 'DUOTONE RED',
    mode: 'dark',
    group: 'SPECIAL',
    accent: '#D71921',
    swatch: ['#050505', '#DCDCDC', '#0F0F0F'],
    blurb: 'GRAYSCALE + RED ACCENTS',
  },
  {
    id: 'ndot-retro',
    name: 'NDOT RETRO',
    mode: 'dark',
    group: 'SPECIAL',
    accent: '#D6CFC7',
    swatch: ['#1C1917', '#D6CFC7', '#24211E'],
    blurb: 'SEPIA RETRO DOT MATRIX',
  },
  {
    id: 'cyber-lab',
    name: 'CYBER LAB',
    mode: 'dark',
    group: 'SPECIAL',
    accent: '#00E0C6',
    swatch: ['#0A0F0E', '#DCF5EF', '#101815'],
    blurb: 'CYAN-GREEN CYBER LAB',
  },
  {
    id: 'ghost-gray',
    name: 'GHOST GRAY',
    mode: 'dark',
    group: 'SPECIAL',
    accent: '#E8E8EA',
    swatch: ['#101014', '#DEDEDF', '#16161A'],
    blurb: 'NEUTRAL GRAY GHOSTS',
  },
  {
    id: 'uhd-dark',
    name: 'UHD DARK',
    mode: 'dark',
    group: 'SPECIAL',
    accent: '#FFFFFF',
    swatch: ['#000000', '#FFFFFF', '#0E0E10'],
    blurb: 'UHD BOOSTED OLED WHITE',
  },
  {
    id: 'printmode',
    name: 'PRINTMODE',
    mode: 'light',
    group: 'SPECIAL',
    accent: '#0A0A0A',
    swatch: ['#E6E4E0', '#0A0A0A', '#F1EFEC'],
    blurb: 'PRINTER-PAPER MAX INK',
  },
  {
    id: 'bloodmoon',
    name: 'BLOODMOON',
    mode: 'dark',
    group: 'SPECIAL',
    accent: '#FF3B3B',
    swatch: ['#0B0204', '#F2E5E8', '#140609'],
    blurb: 'BLOOD MOON RED NIGHT',
  },
]

/** Resolve a theme id (falls back to the default OLED skin). */
export function getTheme(id: string): ThemeDef {
  return THEMES.find((t) => t.id === id) ?? THEMES[0]
}

/** Apply a theme live: data-theme attribute + light/dark base class
 *  + localStorage flash-guard. Also mirrors the mode into next-themes'
 *  storage key so the ThemeProvider class manager agrees with the
 *  UCXP engine (they otherwise fight on first paint). Safe on server. */
export function applyTheme(id: string): void {
  if (typeof document === 'undefined') return
  const theme = getTheme(id)
  const root = document.documentElement
  root.dataset.theme = theme.id
  root.classList.remove('light', 'dark')
  root.classList.add(theme.mode)
  try {
    localStorage.setItem('ucxp.theme', theme.id)
    localStorage.setItem('ucxp.theme-mode', theme.mode)
    localStorage.setItem('theme', theme.mode)
  } catch {
    // private mode / storage disabled — visual theme still applies
  }
}
