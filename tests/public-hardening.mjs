#!/usr/bin/env node
// Public-surface hardening checks: security.txt discovery, the RFC 8615
// change-password location, the transparency page's audit sections, and the
// response headers a browser actually receives.
//
// Usage: BASE_URL=http://127.0.0.1:3194 node tests/public-hardening.mjs
const BASE = (process.env.BASE_URL ?? 'http://127.0.0.1:3194').replace(/\/$/, '')

let passed = 0
const failures = []
const ok = (name) => {
  passed += 1
  console.log(`  ✔ ${name}`)
}
const bad = (name, detail) => {
  failures.push(`${name}: ${detail}`)
  console.log(`  ✘ ${name} — ${detail}`)
}
const check = (name, cond, detail = '') => (cond ? ok(name) : bad(name, detail))

async function get(path, opts = {}) {
  const res = await fetch(`${BASE}${path}`, { redirect: 'manual', ...opts })
  const body = await res.text()
  return { res, body, headers: res.headers }
}

async function main() {
  console.log('[health]')
  const health = await get('/api/health')
  let parsed = {}
  try {
    parsed = JSON.parse(health.body)
  } catch {
    /* reported below */
  }
  check('health answers 200', health.res.status === 200, `got ${health.res.status}`)
  check('health reports ok', parsed?.status === 'ok', JSON.stringify(parsed?.status))
  check('health checks are all ok', Object.values(parsed?.checks ?? {}).every((v) => v === 'ok'), JSON.stringify(parsed?.checks))

  console.log('[security.txt]')
  const txt = await get('/.well-known/security.txt')
  check('served', txt.res.status === 200, `got ${txt.res.status}`)
  for (const field of ['Contact:', 'Expires:', 'Canonical:', 'Preferred-Languages:', 'Policy:']) {
    check(`has ${field}`, txt.body.includes(field))
  }
  check('no unfilled placeholder', !/[<>{]{2,}|YOUR-|example\.com/.test(txt.body))
  const expires = /Expires:\s*(\S+)/.exec(txt.body)?.[1]
  check('Expires is in the future', !!expires && Date.parse(expires) > Date.now(), String(expires))

  const alias = await get('/security.txt')
  check('short alias redirects', [301, 302, 307, 308].includes(alias.res.status), `got ${alias.res.status}`)
  check('alias targets the well-known path', (alias.headers.get('location') ?? '').includes('/.well-known/security.txt'), String(alias.headers.get('location')))

  console.log('[RFC 8615 change-password]')
  const cp = await get('/.well-known/change-password')
  check('redirects', [301, 302, 307, 308].includes(cp.res.status), `got ${cp.res.status}`)
  check('targets the settings page', (cp.headers.get('location') ?? '').includes('/settings'), String(cp.headers.get('location')))

  console.log('[transparency page]')
  const sec = await get('/security')
  check('security page answers 200', sec.res.status === 200, `got ${sec.res.status}`)
  check('lists round 3', /Round 3/i.test(sec.body))
  check('lists the dependency sweep', /1,102 packages|1,?102 packages/i.test(sec.body))
  check('keeps the honest disclaimer', /not Signal-equivalent security|does not claim|What we do not claim/i.test(sec.body))

  console.log('[headers]')
  const home = await get('/')
  check('landing page answers 200', home.res.status === 200, `got ${home.res.status}`)
  const h = home.headers
  check('CSP present', (h.get('content-security-policy') ?? '').includes("default-src 'self'"))
  check('CSP blocks object embeds', (h.get('content-security-policy') ?? '').includes("object-src 'none'"))
  check('CSP blocks framing', (h.get('content-security-policy') ?? '').includes("frame-ancestors 'none'"))
  check('X-Frame-Options DENY', h.get('x-frame-options') === 'DENY', String(h.get('x-frame-options')))
  check('nosniff', h.get('x-content-type-options') === 'nosniff', String(h.get('x-content-type-options')))
  check('HSTS', (h.get('strict-transport-security') ?? '').includes('max-age='), String(h.get('strict-transport-security')))
  check('referrer policy', !!h.get('referrer-policy'), String(h.get('referrer-policy')))
  check('no X-Powered-By', !h.get('x-powered-by'), String(h.get('x-powered-by')))
  check('no eval in production CSP', !(h.get('content-security-policy') ?? '').includes("'unsafe-eval'"))

  console.log(`\npublic-hardening: ${passed} passed, ${failures.length} failed`)
  for (const f of failures) console.log(` - ${f}`)
  process.exit(failures.length === 0 ? 0 : 1)
}

main().catch((err) => {
  console.error('fatal:', err.message)
  process.exit(1)
})
