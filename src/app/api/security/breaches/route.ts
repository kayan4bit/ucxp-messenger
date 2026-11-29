import { NextRequest, NextResponse } from 'next/server'
import { HttpError, requireUser, errorResponse, logSecurityEvent, assertBoundedBody, checkRate } from '@/lib/auth'
import { BreachInfoDTO } from '@/lib/contracts'

// ── Real breach intelligence (HaveIBeenPwned public catalog) ──
// The full public breach directory is fetched (24h cached, no key
// required — https://haveibeenpwned.com/api/v3/breaches) so users
// can audit domains/data classes seen in REAL breaches.
// The monitor checks the *domain* of the account's email — HIBP
// per-address lookups require a paid key, and privacy-wise we would
// never send a user's address to a third party anyway (IP SHIELD).

const CACHE_TTL_MS = 24 * 60 * 60 * 1000
let cache: { at: number; breaches: BreachInfoDTO[] } | null = null

async function fetchBreachCatalog(): Promise<BreachInfoDTO[]> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.breaches
  try {
    const res = await fetch('https://haveibeenpwned.com/api/v3/breaches', {
      headers: { 'User-Agent': 'UCXP-Messenger-Security-Monitor' },
      signal: AbortSignal.timeout(8000),
      cache: 'no-store',
    })
    if (!res.ok) throw new Error(`HIBP ${res.status}`)
    const raw = (await res.json()) as Array<Record<string, unknown>>
    const breaches: BreachInfoDTO[] = raw
      .map((b) => ({
        name: String(b.Name ?? ''),
        domain: String(b.Domain ?? ''),
        breachDate: String(b.BreachDate ?? ''),
        addedDate: String(b.AddedDate ?? ''),
        pwnCount: Number(b.PwnCount ?? 0),
        dataClasses: Array.isArray(b.DataClasses) ? (b.DataClasses as string[]) : [],
        verified: Boolean(b.IsVerified ?? false),
      }))
      .filter((b) => b.name)
      .sort((a, b) => b.pwnCount - a.pwnCount)
    cache = { at: Date.now(), breaches }
    return breaches
  } catch {
    return cache?.breaches ?? []
  }
}

export async function GET(req: NextRequest) {
  try {
    await requireUser(req)
    const list = await fetchBreachCatalog()
    const q = req.nextUrl.searchParams.get('q')?.trim().toLowerCase() ?? ''
    const top = q
      ? list.filter(
          (b) => b.name.toLowerCase().includes(q) || b.domain.toLowerCase().includes(q),
        )
      : list.slice(0, 40)
    return NextResponse.json({ breaches: top, catalogSize: list.length, source: 'HAVEIBEEPWNED-PUBLIC-CATALOG' })
  } catch (err) {
    return errorResponse(err)
  }
}

// POST — domain check: is the email provider of this account among real breaches?
export async function POST(req: NextRequest) {
  try {
    const me = await requireUser(req)
    // SECURITY (audit 6-a #15): each call writes a SecurityEvent — unthrottled,
    // an authed user could spam the shared audit trail the owner monitors.
    if (!checkRate(`breach:${me.id}`, 10, 60_000)) throw new HttpError(429, 'RATE LIMITED')
    assertBoundedBody(req, 4096)
    const body = (await req.json().catch(() => null)) as { domain?: string } | null
    let domain = typeof body?.domain === 'string' ? body.domain.trim().toLowerCase() : ''
    if (!domain && me.email.includes('@')) domain = me.email.split('@')[1] ?? ''
    if (!domain || domain.length > 200) throw new HttpError(400, 'INVALID DOMAIN')
    // SECURITY (audit L-14): audit-log content injection guard. The domain
    // goes into SecurityEvent.detail — strip control characters so a client
    // can't forge misleading multi-line log entries.
    domain = domain.replace(/[\x00-\x1f\x7f]/g, '')
    if (!domain) throw new HttpError(400, 'INVALID DOMAIN')

    const list = await fetchBreachCatalog()
    const hits = list.filter((b) => b.domain === domain)
    logSecurityEvent(
      me.id,
      'BREACH_CHECK',
      `DOMAIN ${domain.toUpperCase()} — ${hits.length} REAL BREACH${hits.length === 1 ? '' : 'ES'} IN CATALOG`,
    )
    // Honest caveat: the biggest dumps (Collection1-5, Synthient, etc.) have
    // no domain tag — a 0-hit result means "no domain-tagged breach", not
    // "provably clean". Say so instead of implying safety.
    const domainless = list.filter((b) => !b.domain)
    return NextResponse.json({
      domain,
      breaches: hits.slice(0, 20),
      checkedAt: new Date().toISOString(),
      catalogSize: list.length,
      note:
        hits.length === 0
          ? `NO DOMAIN-TAGGED BREACHES — BUT ${domainless.length} MEGA-COLLECTIONS IN THE CATALOG DO NOT TAG DOMAINS AND MAY STILL CONTAIN THIS ADDRESS`
          : null,
    })
  } catch (err) {
    return errorResponse(err)
  }
}
