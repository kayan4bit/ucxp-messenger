// The API client must notice a session the server retired mid-flight and
// must not hang forever on a dead gateway. Runs the REAL src/lib/api.ts with a
// stubbed fetch (no server needed).
//   node --import tsx tests/api-client-401.mjs
import assert from 'node:assert/strict'

const realFetch = globalThis.fetch
let calls = 0
let mode = '401'

globalThis.fetch = async (path, init) => {
  calls++
  if (mode === '401') {
    return new Response(JSON.stringify({ error: 'AUTHENTICATION REQUIRED' }), {
      status: 401,
      headers: { 'content-type': 'application/json' },
    })
  }
  if (mode === 'hang') {
    // Mimic a dead gateway: never answers, but honours the abort signal the
    // client attaches (real fetch rejects with AbortError on abort).
    return new Promise((_, reject) => {
      const signal = init?.signal
      if (!signal) return // no timeout wired -> the test would hang, which is the bug
      signal.addEventListener('abort', () =>
        reject(new DOMException('The operation was aborted.', 'AbortError')),
      )
    })
  }
  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

const { api, setAuthToken, setUnauthorizedHandler, ApiError } = await import('../src/lib/api.ts')

let passes = 0
const ok = (name, cond, detail = '') => {
  if (cond) { passes++; console.log('  ok   ' + name) }
  else { console.log('  FAIL ' + name + (detail ? ' — ' + detail : '')); process.exitCode = 1 }
}

// 1. no handler fire while the user is signed OUT (login 401 is normal)
let fired = 0
setUnauthorizedHandler(() => fired++)
mode = '401'
setAuthToken(null)
const wrongPass = await api.login({ username: 'nobody', password: 'wrong' }).catch((e) => e)
ok('login 401 is an ApiError', wrongPass instanceof ApiError && wrongPass.status === 401)
ok('signed-out 401 does not trigger the session teardown', fired === 0, `fired=${fired}`)

// 2. a 401 on an active token triggers the teardown exactly once
setAuthToken('live-token')
const callsBefore = calls
const a = await api.conversations().catch((e) => e)
const b = await api.contacts().catch((e) => e)
ok('both authenticated calls still fail with 401', a?.status === 401 && b?.status === 401)
ok('requests actually went out', calls > callsBefore)
ok('session teardown fired exactly once for two 401s', fired === 1, `fired=${fired}`)

// 3. the auth-entry endpoint never fires it (boot probe owns that case)
setAuthToken('live-token-2')
fired = 0
await api.me().catch(() => null)
ok('/api/auth/me 401 does not fire the teardown', fired === 0, `fired=${fired}`)

// 4. a hanging gateway becomes a labelled timeout, not an eternal spinner
mode = 'hang'
setAuthToken('live-token-3')
// Node's AbortSignal.timeout() timer is unref'd, so keep the loop alive while
// we wait for the client-side deadline to fire.
const keepAlive = setInterval(() => {}, 1000)
const started = Date.now()
const hung = await api.conversations().catch((e) => e)
const elapsed = Date.now() - started
clearInterval(keepAlive)
ok('hung request rejects with a labelled timeout', hung instanceof ApiError && hung.status === 0, String(hung))
ok('timeout is bounded (<= 30s)', elapsed <= 30_000, `${elapsed}ms`)

if (process.exitCode) console.log(`\napi-client-401: ${passes} passed, FAILURES`)
else console.log(`\napi-client-401: ${passes} passed, 0 failed`)
globalThis.fetch = realFetch
