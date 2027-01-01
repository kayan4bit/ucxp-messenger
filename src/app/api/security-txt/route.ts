// RFC 8615 security.txt — served at /.well-known/security.txt via a
// next.config rewrite (dot-paths are not routable as app folders, but
// rewrites to clean API routes are — same mechanism the repo already
// uses for /.well-known/change-password).
//
// Content rules: no placeholders, Contact/Policy point at the real
// transparency page, Expires is always in the future (renewed on every
// request — the file can never go stale and break RFC 8615 §5.3).
import { NextRequest, NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const host =
    request.headers.get('x-forwarded-host') ??
    request.headers.get('host') ??
    'ucxpmessenger-67kj.zai-ai.site'
  const proto = request.headers.get('x-forwarded-proto') ?? 'https'
  const base = `${proto}://${host}`
  const expires = new Date(Date.now() + 180 * 24 * 60 * 60 * 1000).toISOString()

  const body = [
    '# UCXP Messenger — vulnerability disclosure policy (RFC 8615).',
    '# Scope, caveats and what we do NOT claim: see the Policy page.',
    `Contact: ${base}/security`,
    `Expires: ${expires}`,
    'Preferred-Languages: EN',
    `Canonical: ${base}/.well-known/security.txt`,
    `Policy: ${base}/security`,
    '',
  ].join('\n')

  return new NextResponse(body, {
    status: 200,
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'public, max-age=3600',
    },
  })
}
