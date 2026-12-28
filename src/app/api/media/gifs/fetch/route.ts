// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — GET /api/media/gifs/fetch?url=…  (binary proxy)
// Streams GIF bytes from the providers (GIPHY CDN / Wikimedia
// Commons) through THIS server. Hard SSRF guard: allowlisted
// upstream hosts, GIF mime only, size cap, auth required.
// The client then encrypts the bytes (AES-256-GCM) and ships
// them through the normal E2EE media pipeline — the provider
// never learns who chats with whom, and the server only ever
// sees opaque ciphertext once the envelope is built.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { requireUser, errorResponse, HttpError, checkRate } from '@/lib/auth'

export const dynamic = 'force-dynamic'

const UA =
  'UCXPMessenger/1.0 (https://ucxpmessenger-67kj.zai-ai.site; E2EE client GIF proxy) fetch'

// Strict host allowlist (GIPHY media CDN + Wikimedia upload clusters).
const ALLOWED_HOSTS = new Set([
  'upload.wikimedia.org',
  'thumb.wikimedia.org',
  'media.giphy.com',
  ...Array.from({ length: 10 }, (_, i) => `media${i}.giphy.com`),
])

const FETCH_TIMEOUT = 15000
const MAX_BYTES = 25 * 1024 * 1024 // 25 MB hard cap for a single GIF

export async function GET(req: NextRequest) {
  try {
    const me = await requireUser(req)
    // SECURITY (audit W-7): without a per-user cap the proxy is a 25 MB-per-
    // request bandwidth amplifier. BUGFIX (production report): the budget was
    // 10/min while the picker grid loads ~30 thumbnails THROUGH this proxy on
    // every open — one open burned the whole budget, every thumbnail 429'd
    // and GIF SENDS failed with 'GIF FETCH FAILED'. 120/min fits browsing
    // (several searches/min ≈ 30 thumbs each, KB-scale, browser-cached for
    // 1 h) while still bounding scripted abuse well below amplifier scale.
    if (!checkRate(`giffetch:${me.id}`, 120, 60_000)) throw new HttpError(429, 'RATE LIMITED')

    const target = req.nextUrl.searchParams.get('url')
    if (!target) throw new HttpError(400, 'URL REQUIRED')

    let parsed: URL
    try {
      parsed = new URL(target)
    } catch {
      throw new HttpError(400, 'URL INVALID')
    }

    // ── SSRF guard: https only, allowlisted host, no ports/creds ──
    if (parsed.protocol !== 'https:') throw new HttpError(400, 'HTTPS ONLY')
    if (!ALLOWED_HOSTS.has(parsed.hostname)) throw new HttpError(403, 'HOST NOT ALLOWED')
    if (parsed.port) throw new HttpError(403, 'PORT NOT ALLOWED')
    if (parsed.username || parsed.password) throw new HttpError(403, 'CREDENTIALS NOT ALLOWED')
    if (parsed.pathname.includes('..')) throw new HttpError(403, 'PATH NOT ALLOWED')

    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT)
    let upstream: Response
    try {
      upstream = await fetch(parsed.toString(), {
        headers: { 'User-Agent': UA, Accept: 'image/gif,image/*;q=0.8' },
        signal: ctrl.signal,
        cache: 'no-store',
        redirect: 'error', // no redirects through the guard
      })
    } finally {
      clearTimeout(timer)
    }

    if (!upstream.ok) throw new HttpError(502, `UPSTREAM HTTP ${upstream.status}`)
    const mime = upstream.headers.get('content-type') ?? ''
    if (!mime.includes('gif')) throw new HttpError(415, 'GIF ONLY')
    const declared = Number(upstream.headers.get('content-length') ?? 0)
    if (declared > MAX_BYTES) throw new HttpError(413, 'GIF TOO LARGE')

    const buf = await upstream.arrayBuffer()
    if (buf.byteLength > MAX_BYTES) throw new HttpError(413, 'GIF TOO LARGE')

    return new NextResponse(buf, {
      status: 200,
      headers: {
        'Content-Type': 'image/gif',
        'Cache-Control': 'private, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
      },
    })
  } catch (err) {
    return errorResponse(err)
  }
}
