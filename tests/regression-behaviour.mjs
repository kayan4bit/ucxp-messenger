// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — behaviour regressions that users actually feel
//
//   BASE_URL=http://127.0.0.1:3180 node tests/regression-behaviour.mjs
//
// Covers: registration/profile, two-user isolation, duplicate sends,
// retraction rights, TTL expiry, session revocation, search leakage.
// Every check drives the real HTTP API of a running server.
// ─────────────────────────────────────────────────────────────
import { assertTestDatabase } from './_guard.mjs'
assertTestDatabase('regression-behaviour.mjs')

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:3000'
let pass = 0, fail = 0
const ok = (n, c, d = '') => { if (c) { pass++; console.log('  ok   ' + n) } else { fail++; console.log('  FAIL ' + n + (d ? ' — ' + d : '')) } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function client() {
  const jar = new Map()
  return {
    jar,
    async call(path, { method = 'GET', body } = {}) {
      const h = {}
      if (body !== undefined) h['content-type'] = 'application/json'
      if (jar.size) h.cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ')
      const res = await fetch(BASE + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) })
      for (const c of res.headers.getSetCookie?.() ?? []) {
        const [pair] = c.split(';'); const i = pair.indexOf('=')
        const v = pair.slice(i + 1)
        if (v) jar.set(pair.slice(0, i), v); else jar.delete(pair.slice(0, i))
      }
      const text = await res.text()
      let data = null; try { data = text ? JSON.parse(text) : null } catch { data = text }
      return { status: res.status, data }
    },
  }
}

const b64 = (s) => Buffer.from(s).toString('base64')
const jwk = (s) => ({ kty: 'EC', crv: 'P-256', x: b64(s + '-x'), y: b64(s + '-y') })
let seq = 0
const uniq = (p) => `${p}${Date.now().toString(36)}${seq++}`.slice(0, 22)

async function register(name) {
  const c = client()
  const res = await c.call('/api/auth/register', {
    method: 'POST',
    body: {
      username: name,
      password: 'correct horse battery staple',
      displayName: name,
      publicIdentityKey: jwk(name),
      signingPublicKey: jwk(name + '-sig'),
      vaultBlob: b64(name + '-vault'),
      vaultSalt: b64(name + '-salt'),
      deviceToken: 'dev-' + name,
    },
  })
  return { c, res, id: res.data?.user?.id }
}

const A = await register(uniq('ra'))
const B = await register(uniq('rb'))
const C = await register(uniq('rc'))
ok('register A/B/C succeed', A.res.status === 200 && B.res.status === 200 && C.res.status === 200,
  `${A.res.status}/${B.res.status}/${C.res.status}`)

const conv = await A.c.call('/api/conversations', { method: 'POST', body: { userIds: [B.id], type: 'DIRECT' } })
const convId = conv.data?.conversation?.id
ok('direct conversation created', !!convId, JSON.stringify(conv.data).slice(0, 100))

const send = (cl, text, extra = {}) => cl.call(`/api/conversations/${convId}/messages`, {
  method: 'POST',
  body: { kind: 'TEXT', ciphertext: b64(text), iv: b64('iv-' + text), signature: b64('sig'), ...extra },
})

const first = await send(A.c, 'hello-once')
ok('message send works', first.status === 200 && !!first.data?.message?.id, first.status + ' ' + JSON.stringify(first.data).slice(0, 90))

// ── duplicate protection: identical envelope must not double-store ──
const again = await send(A.c, 'hello-once')
ok('identical envelope is reported as duplicate', again.data?.duplicate === true, JSON.stringify(again.data).slice(0, 90))
const after = await B.c.call(`/api/conversations/${convId}/messages?limit=50`)
const hellos = (after.data?.messages ?? []).filter((m) => m.ciphertext === b64('hello-once'))
ok('duplicate send stored once', hellos.length === 1, `stored ${hellos.length}`)

// ── isolation: C is not a member ──
const peek = await C.c.call(`/api/conversations/${convId}/messages`)
ok('non-member cannot read the thread', peek.status === 404 || peek.status === 403, `status ${peek.status}`)
const intrude = await C.c.call(`/api/conversations/${convId}/messages`, {
  method: 'POST',
  body: { kind: 'TEXT', ciphertext: b64('intruder'), iv: b64('iv-intruder') },
})
ok('non-member cannot post', intrude.status === 404 || intrude.status === 403, `status ${intrude.status}`)

// ── retraction rights ──
const msgId = first.data.message.id
const steal = await B.c.call(`/api/conversations/${convId}/messages/${msgId}`, { method: 'DELETE', body: { mode: 'EVERYONE' } })
ok('recipient cannot retract for everyone', steal.status === 403, `status ${steal.status}`)
const mine = await A.c.call(`/api/conversations/${convId}/messages/${msgId}`, { method: 'DELETE', body: { mode: 'EVERYONE' } })
ok('sender can retract for everyone', mine.status === 200, `status ${mine.status}`)

// ── message editing (sender-only, re-sealed, stamped) ──
const editable = await send(A.c, 'first-draft')
const editId = editable.data?.message?.id
const strangerEdit = await B.c.call(`/api/conversations/${convId}/messages/${editId}`, {
  method: 'PATCH',
  body: { ciphertext: b64('hijacked'), iv: b64('iv-hijack') },
})
ok('recipient cannot rewrite the sender message', strangerEdit.status === 403, `status ${strangerEdit.status}`)
const ownEdit = await A.c.call(`/api/conversations/${convId}/messages/${editId}`, {
  method: 'PATCH',
  body: { ciphertext: b64('second-draft'), iv: b64('iv-second'), signature: b64('sig2') },
})
ok('sender can rewrite the message', ownEdit.status === 200 && ownEdit.data?.message?.ciphertext === b64('second-draft'), `status ${ownEdit.status}`)
ok('first rewrite stamps editedAt', !!ownEdit.data?.message?.editedAt, JSON.stringify(ownEdit.data?.message ?? {}).slice(0, 90))
const editedAt1 = ownEdit.data?.message?.editedAt
await sleep(1100)
const secondEdit = await A.c.call(`/api/conversations/${convId}/messages/${editId}`, {
  method: 'PATCH',
  body: { ciphertext: b64('third-draft'), iv: b64('iv-third') },
})
ok('later rewrites keep the original editedAt', secondEdit.data?.message?.editedAt === editedAt1,
   `${editedAt1} -> ${secondEdit.data?.message?.editedAt}`)
const peerView = await B.c.call(`/api/conversations/${convId}/messages?limit=50`)
const seen = (peerView.data?.messages ?? []).find((m) => m.id === editId)
ok('recipient sees the rewritten ciphertext + editedAt', seen?.ciphertext === b64('third-draft') && !!seen?.editedAt,
   JSON.stringify(seen ?? {}).slice(0, 90))
const unknownEdit = await A.c.call(`/api/conversations/${convId}/messages/does-not-exist`, {
  method: 'PATCH',
  body: { ciphertext: b64('x'), iv: b64('iv-x') },
})
ok('editing an unknown message is 404', unknownEdit.status === 404, `status ${unknownEdit.status}`)

// ── disappearing messages ──
const ttl = await send(A.c, 'burn-after-5s', { ttlSeconds: 5 })
ok('ttl message accepted', ttl.status === 200 && ttl.data?.message?.expiresAt, JSON.stringify(ttl.data).slice(0, 90))
await sleep(6500)
const post = await B.c.call(`/api/conversations/${convId}/messages?limit=50`)
const burned = (post.data?.messages ?? []).some((m) => m.ciphertext === b64('burn-after-5s'))
ok('expired message is not served after its TTL', burned === false, 'still visible')

// ── read cursor must not travel backwards ──
const r1 = await A.c.call(`/api/conversations/${convId}/read`, { method: 'POST', body: {} })
await sleep(120)
const r2 = await B.c.call(`/api/conversations/${convId}/messages?limit=5`)
const readA = (r2.data?.messages ?? []).length >= 0
ok('read receipt round-trips', r1.status === 200 && !!r1.data?.lastReadAt, `status ${r1.status}`)
const stale = await A.c.call(`/api/conversations/${convId}/read`, { method: 'POST', body: { at: new Date(Date.now() - 3600_000).toISOString() } })
ok('client cannot rewind its own read cursor', !stale.data?.lastReadAt || Date.parse(stale.data.lastReadAt) >= Date.parse(r1.data.lastReadAt),
  `before=${r1.data?.lastReadAt} after=${stale.data?.lastReadAt}`)

// ── search must not leak a blocked user ──
const block = await A.c.call('/api/privacy/blocks', { method: 'POST', body: { userId: B.id } })
ok('block a user', block.status === 200 || block.status === 201, `status ${block.status}`)
const search = await A.c.call('/api/users?q=' + encodeURIComponent(B.res.data.user.username))
const hit = (search.data?.users ?? []).some((u) => u.id === B.id)
ok('blocked user does not surface in search results', hit === false, 'blocked user still returned')
const afterBlockSend = await B.c.call(`/api/conversations/${convId}/messages`, {
  method: 'POST',
  body: { kind: 'TEXT', ciphertext: b64('blocked-write'), iv: b64('iv-blocked-write') },
})
ok('blocked peer cannot post into the thread', afterBlockSend.status === 403, `status ${afterBlockSend.status}`)

// ── session revocation kills the cookie immediately ──
const sessions = await A.c.call('/api/sessions')
const list = Array.isArray(sessions.data) ? sessions.data : (sessions.data?.sessions ?? [])
ok('sessions list returns entries', list.length >= 1, `count ${list.length}`)
if (list[0]?.id) {
  const revoke = await A.c.call(`/api/sessions/${list[0].id}`, { method: 'DELETE' })
  const me = await A.c.call('/api/auth/me')
  ok('revoking the current session ends it', revoke.status === 200 && me.status === 401, `revoke ${revoke.status} me ${me.status}`)
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
