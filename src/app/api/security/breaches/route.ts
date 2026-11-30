import { NextRequest, NextResponse } from 'next/server'
import { requireUser, errorResponse } from '@/lib/auth'
import { BreachInfoDTO } from '@/lib/contracts'

// ── Real breach intelligence (HaveIBeenPwned public catalog) ──
// The full public breach directory is fetched (24h cached, no key
// required — https://haveibeenpwned.com/api/v3/breaches) so users
// can audit domains/data classes seen in REAL breaches.
// Accounts are USERNAME-ONLY — there is no account email whose
// domain could be checked, so only the read-only catalog is exposed.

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
