// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — GET /api/media/gifs  (metadata proxy)
// GIF discovery with a provider cascade:
//   1. GIPHY  (api.giphy.com/v1 — search + trending, the UX users
//      expect; key kept server-side, env GIF_GIPHY_KEY overrides)
//   2. WIKIMEDIA COMMONS (open-content, key-free) — automatic
//      fallback when Giphy is unreachable / rate-limited / revoked.
// All provider traffic originates from THIS server: user IPs are
// never exposed to the upstream, and only GIF metadata leaves the
// trust boundary. Results are cached in memory (10 min).
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { requireUser, errorResponse, HttpError, checkRate } from '@/lib/auth'

export const dynamic = 'force-dynamic'

// ── upstream config ──────────────────────────────────────────
const GIPHY_API = 'https://api.giphy.com/v1'
// SECURITY (2026-12-30 audit M-9): the key used to have a hardcoded
// fallback in source — anyone reading the repo could burn the quota or
// get it revoked. It is now ENV-ONLY; when unset the route serves the
// Wikimedia Commons cascade instead (still fully functional).
const GIPHY_KEY = process.env.GIF_GIPHY_KEY || ''
const COMMONS_API = 'https://commons.wikimedia.org/w/api.php'
const UA =
  'UCXPMessenger/1.0 (https://ucxpmessenger-67kj.zai-ai.site; E2EE client GIF proxy) fetch'

const FETCH_TIMEOUT = 9000
const CACHE_TTL_MS = 10 * 60 * 1000
const CACHE_MAX = 300
const MAX_LIMIT = 40

interface GifItem {
  id: string
  title: string
  previewUrl: string
  fullUrl: string
  width: number
  height: number
  bytes: number
  license: string
  pageUrl: string
  provider: 'giphy' | 'commons'
}

// ── in-memory cache (metadata only; nothing user-identifying) ─
const cache = new Map<string, { at: number; items: GifItem[]; provider: string }>()

function cacheGet(key: string): { items: GifItem[]; provider: string } | null {
  const hit = cache.get(key)
  if (!hit) return null
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    cache.delete(key)
    return null
  }
  return { items: hit.items, provider: hit.provider }
}

function cacheSet(key: string, items: GifItem[], provider: string) {
  if (cache.size >= CACHE_MAX) {
    const oldest = [...cache.entries()].sort((a, b) => a[1].at - b[1].at)[0]
    if (oldest) cache.delete(oldest[0])
  }
  cache.set(key, { at: Date.now(), items, provider })
}

// ── GIPHY search / trending ──────────────────────────────────
type GiphyImage = { url?: string; width?: string; height?: string; size?: string }
type GiphyGif = {
  id?: string
  title?: string
  slug?: string
  rating?: string
  bitly_gif_url?: string
  url?: string
  images?: Record<string, GiphyImage>
}

async function giphySearch(term: string, limit: number): Promise<GifItem[]> {
  // ENV-ONLY key: no key configured → the provider cascade falls through
  // to Wikimedia Commons immediately (no wasted upstream call).
  if (!GIPHY_KEY) throw new Error('GIPHY key not configured (GIF_GIPHY_KEY)')
  const isTrending = /^(trending|popular)$/i.test(term)
  const params = new URLSearchParams({
    api_key: GIPHY_KEY,
    limit: String(limit),
    rating: 'g', // family-friendly only — messenger standard
    bundle: 'messaging_non_clips', // mp4-aware bundle, best small variants
  })
  if (isTrending) {
    params.set('q', '')
  } else {
    params.set('q', term)
  }
  const path = isTrending ? '/gifs/trending' : '/gifs/search'
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT)
  try {
    const res = await fetch(`${GIPHY_API}${path}?${params.toString()}`, {
      headers: { Accept: 'application/json' },
      signal: ctrl.signal,
      // No credentials, no cookies, nothing user-identifying upstream.
      cache: 'no-store',
    })
    if (!res.ok) throw new Error(`GIPHY HTTP ${res.status}`)
    const data = (await res.json()) as { data?: GiphyGif[]; meta?: { status?: number } }
    if ((data.meta?.status ?? 200) !== 200) throw new Error(`GIPHY meta ${data.meta?.status}`)
    const items: GifItem[] = []
    for (const g of data.data ?? []) {
      const imgs = g.images ?? {}
      // Preview: tiny animated gif. Full: a SIZE-BOUNDED rendition — the
      // E2EE image pipeline caps sends at 5 MB, so 'original' (often 5–15 MB)
      // made every large pick a guaranteed downstream refusal with no
      // warning in the picker. Prefer downsized_medium / fixed_width when
      // they fit the cap; fall back to original only when nothing smaller
      // exists (the send path then surfaces the honest too-large toast).
      const preview = imgs.fixed_width_small?.url ?? imgs.fixed_width?.url ?? imgs.preview_gif?.url
      const IMG_CAP = 5 * 1024 * 1024
      let full = imgs.original?.url ?? imgs.downsized_medium?.url ?? imgs.fixed_width?.url ?? ''
      let bytes = Number(imgs.original?.size ?? imgs.downsized_medium?.size ?? 0) || 0
      for (const c of [imgs.downsized_medium, imgs.fixed_width, imgs.original]) {
        if (!c?.url) continue
        const s = Number(c.size ?? 0) || 0
        if (s <= IMG_CAP) {
          full = c.url
          bytes = s
          break
        }
      }
      if (!full || !preview) continue
      const w = Number(imgs.original?.width ?? imgs.fixed_width?.width ?? 0) || 0
      const h = Number(imgs.original?.height ?? imgs.fixed_width?.height ?? 0) || 0
      items.push({
        id: `giphy:${g.id ?? full.slice(0, 64)}`,
        title: (g.title || g.slug?.split('-').slice(0, -1).join(' ') || 'GIF').trim().slice(0, 80),
        previewUrl: preview,
        fullUrl: full,
        width: w,
        height: h,
        bytes,
        license: 'GIPHY Terms (via GIPHY API)',
        pageUrl: g.url ?? '',
        provider: 'giphy',
      })
    }
    return items
  } finally {
    clearTimeout(timer)
  }
}

// ── commons search (fallback) ────────────────────────────────

async function commonsSearch(term: string, limit: number): Promise<GifItem[]> {
  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    generator: 'search',
    // CirrusSearch on Commons: exact mime filter + term.
    gsrsearch: `filemime:image/gif ${term}`,
    gsrnamespace: '6',
    gsrlimit: String(limit),
    prop: 'imageinfo',
    iiprop: 'url|size|mime|extmetadata',
    iiurlwidth: '260',
    iiextmetadatafilter: 'LicenseShortName',
    origin: '*',
  })

  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT)
  try {
    const res = await fetch(`${COMMONS_API}?${params.toString()}`, {
      headers: { 'User-Agent': UA, Accept: 'application/json' },
      signal: ctrl.signal,
      cache: 'no-store',
    })
    if (!res.ok) throw new Error(`COMMONS HTTP ${res.status}`)
    const data = (await res.json()) as {
      query?: {
        pages?: Record<
          string,
          {
            title?: string
            imageinfo?: Array<{
              thumburl?: string
              url?: string
              descriptionurl?: string
              width?: number
              height?: number
              size?: number
              extmetadata?: Record<string, { value?: string }>
            }>
          }
        >
      }
    }
    const pages = Object.values(data.query?.pages ?? {})
    const items: GifItem[] = []
    for (const p of pages) {
      const info = p.imageinfo?.[0]
      const full = info?.url
      const preview = info?.thumburl
      if (!full || !preview) continue
      items.push({
        id: (p.title ?? full).slice(0, 120),
        title: (p.title ?? 'GIF').replace(/^File:/, '').replace(/\.gif$/i, ''),
        previewUrl: preview,
        fullUrl: full,
        width: info.width ?? 0,
        height: info.height ?? 0,
        bytes: info.size ?? 0,
        license: info.extmetadata?.LicenseShortName?.value ?? 'Free license',
        pageUrl: info.descriptionurl ?? '',
        provider: 'commons',
      })
    }
    return items
  } finally {
    clearTimeout(timer)
  }
}

// GET /api/media/gifs?q=term&limit=24  → { items: GifItem[], provider }
export async function GET(req: NextRequest) {
  try {
    const me = await requireUser(req) // authenticated users only
    // AUDIT C6-M3: every uncached query triggers an outbound server-side
    // fetch (9s socket). Unthrottled, an authed user could open thousands of
    // parallel upstream fetches per minute (amplifier + upstream-ban risk).
    if (!checkRate(`gifs:${me.id}`, 30, 60_000)) throw new HttpError(429, 'RATE LIMITED')

    const raw = (req.nextUrl.searchParams.get('q') ?? '').trim()
    const q = raw.replace(/[\r\n\t]/g, ' ').slice(0, 80)
    const limit = Math.min(
      MAX_LIMIT,
      Math.max(6, Number(req.nextUrl.searchParams.get('limit') ?? 24) || 24),
    )
    if (!q) return NextResponse.json({ items: [] })

    const key = `${q.toLowerCase()}::${limit}`
    const cached = cacheGet(key)
    if (cached) return NextResponse.json({ items: cached.items, provider: cached.provider, cached: true })

    // Provider cascade: GIPHY → COMMONS. Empty Giphy results also fall
    // through to Commons so obscure queries still return something.
    let items: GifItem[] = []
    let provider = 'none'
    try {
      items = await giphySearch(q, limit)
      if (items.length) provider = 'giphy'
    } catch (giphyErr) {
      console.error('[GIFS] giphy failed, falling back to commons:', (giphyErr as Error).message)
    }
    if (!items.length) {
      items = await commonsSearch(q, limit)
      if (items.length) provider = 'commons'
    }

    cacheSet(key, items, provider)
    return NextResponse.json({ items, provider, cached: false })
  } catch (err) {
    return errorResponse(err)
  }
}
