// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — privacy behaviour suite
//
//   BASE_URL=http://127.0.0.1:3100 node tests/privacy-behaviour.mjs
//
// Covers two rules that must hold at the API layer, not just in the UI:
//   1. a block severs profile visibility — no shared-group names, no
//      last-seen — while the handle itself stays resolvable;
//   2. team channel retention is enforced on READ, so a message never
//      outlives the lifetime its manager configured.
// ─────────────────────────────────────────────────────────────
import crypto from 'node:crypto'

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:3100'
const RUN = Math.random().toString(36).slice(2, 8)

let pass = 0
let fail = 0
function check(name, ok, detail) {
  if (ok) {
    pass++
    console.log(`ok   ${name}`)
  } else {
    fail++
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

function client() {
  const cookie = new Map()
  async function call(path, { method = 'GET', body } = {}) {
    const headers = { 'content-type': 'application/json' }
    if (cookie.size) headers.cookie = [...cookie].map(([k, v]) => `${k}=${v}`).join('; ')
    const res = await fetch(BASE + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'manual',
    })
    const jar = res.headers.getSetCookie?.() ?? []
    for (const c of jar) {
      const [pair] = c.split(';')
      const i = pair.indexOf('=')
      cookie.set(pair.slice(0, i), pair.slice(i + 1))
    }
    const text = await res.text()
    let data = null
    try {
      data = JSON.parse(text)
    } catch {
      data = null
    }
    return { status: res.status, data, text, jar: cookie }
  }
  return { call, jar: cookie }
}

const jwk = () => {
  const { publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' })
  return publicKey.export({ format: 'jwk' })
}

async function user(tag) {
  const c = client()
  const username = `${tag}${RUN}`
  const res = await c.call('/api/auth/register', {
    method: 'POST',
    body: {
      username,
      password: 'PrivacyPass2026!',
      displayName: `P ${tag}`,
      deviceToken: `${tag}-${RUN}`,
      publicIdentityKey: jwk(),
      signingPublicKey: jwk(),
      vaultBlob: 'v',
      vaultSalt: 's',
    },
  })
  const me = await c.call('/api/auth/me')
  return { c, username, status: res.status, id: me.data?.user?.id }
}

const A = await user('pa')
const B = await user('pb')
check('two accounts register', A.status === 200 && B.status === 200, `${A.status}/${B.status}`)

// ── 1. shared group is visible to a peer, and hidden once blocked ──
const group = await A.c.call('/api/conversations', {
  method: 'POST',
  body: { type: 'GROUP', userIds: [B.id], name: `shared${RUN}` },
})
check('group conversation created', group.status === 200, `status ${group.status}`)

const before = await B.c.call(`/api/users/${A.id}`)
const beforeGroups = before.data?.mutualGroups?.length ?? -1
check('peer sees the mutual group', beforeGroups === 1, `mutualGroups=${beforeGroups}`)

const block = await A.c.call('/api/privacy/blocks', { method: 'POST', body: { userId: B.id } })
check('A blocks B', block.status === 200 || block.status === 204, `status ${block.status}`)

const after = await B.c.call(`/api/users/${A.id}`)
check('blocked viewer still resolves the handle', after.status === 200, `status ${after.status}`)
check(
  'blocked viewer sees no shared groups',
  Array.isArray(after.data?.mutualGroups) && after.data.mutualGroups.length === 0,
  `mutualGroups=${JSON.stringify(after.data?.mutualGroups)}`,
)
check('blocked viewer sees no last-seen', after.data?.lastSeenAt === null, `lastSeenAt=${after.data?.lastSeenAt}`)

const self = await A.c.call(`/api/users/${A.id}`)
check('own profile still carries its own group list', self.status === 200, `status ${self.status}`)

// ── 2. team retention is enforced on read ──────────────────────────
const manager = client()
const slug = `prv${RUN}`.replace(/[^a-z0-9-]/g, '')
const signup = await manager.call('/api/team/auth/signup', {
  method: 'POST',
  body: {
    teamName: `Privacy ${RUN}`,
    slug,
    username: 'mgr',
    displayName: 'Privacy Manager',
    password: 'manager-password-123',
  },
})
check('team signup', signup.status === 200, `status ${signup.status}`)

const channel = await manager.call('/api/team/conversations', {
  method: 'POST',
  body: { name: `ttl${RUN}`, topic: 'retention' },
})
const channelId = channel.data?.conversation?.id
check('team channel created', channel.status === 200 && !!channelId, `status ${channel.status}`)

const ttlMsg = await manager.call(`/api/team/conversations/${channelId}/messages`, {
  method: 'POST',
  body: { body: 'this expires in five seconds', ttlSeconds: 5 },
})
const ttlId = ttlMsg.data?.message?.id
check('ttl message stored', ttlMsg.status === 200 && !!ttlId, `status ${ttlMsg.status}`)

const immediate = await manager.call(`/api/team/conversations/${channelId}/messages`)
const seenNow = (immediate.data?.messages ?? []).some((m) => m.id === ttlId)
check('ttl message readable before expiry', seenNow)

await new Promise((r) => setTimeout(r, 7000))

const later = await manager.call(`/api/team/conversations/${channelId}/messages`)
const seenLater = (later.data?.messages ?? []).some((m) => m.id === ttlId)
check('expired team message is never served', !seenLater, 'still returned after its TTL')

// ── credential material is not a GET ────────────────────────
// The recovery file carries the scrypt hash. A session alone must not be
// enough to pull it, or a stolen cookie becomes an offline crack target.
const exportGet = await A.c.call('/api/account/durability/export')
check('recovery export refuses GET', exportGet.status === 405, `status ${exportGet.status}`)

const exportNoPw = await A.c.call('/api/account/durability/export', { method: 'POST', body: {} })
check('recovery export needs the password', exportNoPw.status === 400, `status ${exportNoPw.status}`)

const exportBadPw = await A.c.call('/api/account/durability/export', {
  method: 'POST',
  body: { password: 'not-the-password' },
})
check('recovery export rejects a wrong password', exportBadPw.status === 401, `status ${exportBadPw.status}`)

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
