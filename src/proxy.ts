import { NextResponse, type NextRequest } from 'next/server'
import { SESSION_COOKIE } from '@/lib/contracts'

// The app shell is a client component that gates itself after boot, which means
// an anonymous visitor (or a crawler) downloads the whole shell before being
// told to sign in. A cookie-presence check here answers that case with a
// redirect instead. It is deliberately *not* verification: a stale cookie still
// reaches the shell, which then validates the session against the API and shows
// the auth screen. Authorization never depends on this file.
//
// Next.js 16 renamed the `middleware` file convention to `proxy`; this is that
// migration (same matcher, same behavior, current convention).
//
// ─────────────────────────────────────────────────────────────
// CSP NONCE (2026-12-30, audit HIGH-4): the previous CSP allowed
// 'unsafe-inline' scripts. In an E2EE app where a single XSS can read
// sealed key material, that is an existential blast radius. Every
// response now carries a per-request nonce + 'strict-dynamic' policy;
// Next reads the CSP from the REQUEST headers (contract) and stamps the
// nonce on every script it injects. 'unsafe-inline' is retained ONLY as
// the legacy-browser fallback — engines that understand 'strict-dynamic'
// ignore it, old browsers that don't would otherwise have no policy.
// ─────────────────────────────────────────────────────────────

function cspWithNonce(nonce: string): string {
  const scriptSrc = [
    `'self'`,
    `'nonce-${nonce}'`,
    `'strict-dynamic'`,
    `'wasm-unsafe-eval'`,
    // legacy-browser fallback (ignored by strict-dynamic-aware engines)
    `'unsafe-inline'`,
    ...(process.env.NODE_ENV !== 'production' ? [`'unsafe-eval'`] : []),
  ].join(' ')
  return [
    `default-src 'self'`,
    // wasm-unsafe-eval: MediaPipe face-detection WASM (self-hosted,
    // on-device AI privacy) needs WebAssembly compilation. This token
    // permits ONLY wasm compilation — JS eval stays blocked.
    `script-src ${scriptSrc}`,
    `style-src 'self' 'unsafe-inline'`,
    `font-src 'self'`,
    // `https://media*.giphy.com` is not a valid CSP host-source and
    // browsers dropped the whole entry; GIPHY serves media from
    // media0..media4.giphy.com, so wildcard the subdomain properly.
    `img-src 'self' data: blob: https://*.giphy.com https://upload.wikimedia.org https://thumb.wikimedia.org`,
    `media-src 'self' blob: data:`,
    `connect-src 'self'`,
    `worker-src 'self'`,
    `object-src 'none'`,
    `base-uri 'self'`,
    `form-action 'self'`,
    `frame-ancestors 'none'`,
  ].join('; ')
}

export function proxy(req: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64')
  const csp = cspWithNonce(nonce)

  const requestHeaders = new Headers(req.headers)
  // The Next contract: the nonce is extracted from the CSP header on the
  // REQUEST and applied to every script Next injects; x-nonce is what the
  // root layout reads to stamp the inline theme bootstrap.
  requestHeaders.set('x-nonce', nonce)
  requestHeaders.set('Content-Security-Policy', csp)

  const applyHeaders = (res: NextResponse) => {
    res.headers.set('Content-Security-Policy', csp)
    return res
  }

  // Auth-gate redirect (unchanged scope): exactly the shell paths that
  // used to be matched — everywhere else just gets the CSP nonce stamp.
  const needsAuth =
    req.nextUrl.pathname === '/chat' ||
    req.nextUrl.pathname === '/app' ||
    req.nextUrl.pathname === '/settings'
  if (needsAuth && !req.cookies.get(SESSION_COOKIE)?.value) {
    const url = req.nextUrl.clone()
    url.pathname = '/signin'
    url.search = ''
    return applyHeaders(NextResponse.redirect(url, 307))
  }
  return applyHeaders(NextResponse.next({ request: { headers: requestHeaders } }))
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|icons/|sfx/|sounds/|screens/|brand/|demo/|sw\\.js|manifest\\.webmanifest|favicon\\.ico|robots\\.txt).*)'],
}
