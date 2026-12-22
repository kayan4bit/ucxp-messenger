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
export function proxy(req: NextRequest) {
  if (req.cookies.get(SESSION_COOKIE)?.value) return NextResponse.next()
  const url = req.nextUrl.clone()
  url.pathname = '/signin'
  url.search = ''
  return NextResponse.redirect(url, 307)
}

export const config = {
  matcher: ['/chat', '/app', '/settings'],
}
