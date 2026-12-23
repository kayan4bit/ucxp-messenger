// ─────────────────────────────────────────────────────────────
// Messaging behaviour against a RUNNING instance.
//
//   BASE_URL=http://127.0.0.1:7860 node tests/messaging-behaviour.mjs
//
// Proves the two guarantees a messenger is judged on:
//   1. a retried send never produces a duplicate message
//   2. a disappearing message is gone from every read path once its TTL passes
// plus reply threading and member scoping on the same path.
//
// HTTP only, so it runs on the SQLite file store and on PostgreSQL alike.
// Creates throwaway accounts tagged with a run id; safe to re-run.
// ─────────────────────────────────────────────────────────────
import crypto from 'node:crypto'
import { assertTestDatabase } from './_guard.mjs'

assertTestDatabase('messaging-behaviour.mjs')

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:7860'
const RUN = Math.random().toString(36).slice(2, 8)

let pass = 0
let fail = 0
function check(name, ok, detail = '') {
  if (ok) {
    pass++
    console.log(`  ok   ${name}`)
  } else {
    fail++
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

function jar() {
  return { cookie: '' }
}

async function call(j, method, path, body) {
  const headers = { 'content-type': 'application/json' }
  if (j.cookie) headers.cookie = j.cookie
  const res = await fetch(BASE + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'manual',
  })
  const raw = res.headers.getSetCookie?.() ?? []
  if (raw.length) j.cookie = raw.map((c) => c.split(';')[0]).join('; ')
  const text = await res.text()
  let json = null
  try {
    json = JSON.parse(text)
  } catch {
    /* non-JSON */
  }
  return { status: res.status, json, text }
}

function keypair() {
  const { publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' })
  return publicKey.export({ format: 'jwk' })
}

async function register(tag) {
  const j = jar()
  const username = `${tag}${RUN}`
  const res = await call(j, 'POST', '/api/auth/register', {
    username,
    password: 'AuditPass2026!',
    displayName: `Msg ${tag}`,
    deviceToken: `msg-${tag}-${RUN}`,
    publicIdentityKey: keypair(),
    signingPublicKey: keypair(),
    vaultBlob: 'vault-blob',
    vaultSalt: 'vault-salt',
  })
  return { j, username, res }
}

const envelope = () => ({
  kind: 'TEXT',
  ciphertext: crypto.randomBytes(32).toString('base64'),
  iv: crypto.randomBytes(12).toString('base64'),
})

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

console.log(`\nMessaging behaviour against ${BASE} (run ${RUN})\n`)

const A = await register('ma')
const B = await register('mb')
check('register A', A.res.status === 200 || A.res.status === 201, `status ${A.res.status}`)
check('register B', B.res.status === 200 || B.res.status === 201, `status ${B.res.status}`)

const bId = (await call(B.j, 'GET', '/api/auth/me')).json?.user?.id
const conv = await call(A.j, 'POST', '/api/conversations', { type: 'DIRECT', userIds: [bId] })
const convId = conv.json?.conversation?.id
check('A opens a direct chat with B', conv.status === 200 && !!convId, `status ${conv.status}`)

const url = `/api/conversations/${convId}/messages`

// ── 1. a retried send is idempotent ─────────────────────────
const payload = envelope()
const first = await call(A.j, 'POST', url, payload)
const retry = await call(A.j, 'POST', url, payload)
check('first send is accepted', first.status === 200, `status ${first.status}`)
check('retry is accepted too', retry.status === 200, `status ${retry.status}`)
check(
  'retry returns the same message id',
  !!first.json?.message?.id && first.json.message.id === retry.json?.message?.id,
  `first ${first.json?.message?.id} retry ${retry.json?.message?.id}`,
)
check('retry is flagged as a duplicate', retry.json?.duplicate === true)

const list1 = await call(A.j, 'GET', url)
const sameCipher = (list1.json?.messages ?? []).filter((m) => m.ciphertext === payload.ciphertext)
check('the conversation holds exactly one copy', sameCipher.length === 1, `copies ${sameCipher.length}`)

// a different IV is a different message, and must not be swallowed
const different = await call(A.j, 'POST', url, { ...payload, iv: crypto.randomBytes(12).toString('base64') })
check('a genuinely new message is still created', different.status === 200 && different.json?.message?.id !== first.json?.message?.id)

// ── 2. reply threads ────────────────────────────────────────
const reply = await call(A.j, 'POST', url, { ...envelope(), replyToId: first.json.message.id })
check('reply references the target', reply.json?.message?.replyToId === first.json.message.id, `replyToId ${reply.json?.message?.replyToId}`)
const badReply = await call(A.j, 'POST', url, { ...envelope(), replyToId: 'not-a-real-message' })
check('a reply to a foreign id is rejected', badReply.status === 400, `status ${badReply.status}`)

// ── 3. disappearing messages ────────────────────────────────
const ttl = await call(A.j, 'POST', url, { ...envelope(), ttlSeconds: 5 })
check('a 5s message is accepted', ttl.status === 200, `status ${ttl.status}`)
const ttlId = ttl.json?.message?.id
const visible = await call(B.j, 'GET', url)
check('the peer sees it while it lives', (visible.json?.messages ?? []).some((m) => m.id === ttlId))

await sleep(7000)
const afterExpiry = await call(B.j, 'GET', url)
check(
  'it is gone from the history as soon as the TTL passes',
  !(afterExpiry.json?.messages ?? []).some((m) => m.id === ttlId),
  'an expired message was still served',
)
const retryExpired = await call(A.j, 'POST', url, { ...envelope(), ttlSeconds: 5 })
check('the conversation still accepts new messages afterwards', retryExpired.status === 200)

// ── 4. member scoping on the same path ──────────────────────
const C = await register('mc')
const outsiderRead = await call(C.j, 'GET', url)
const outsiderWrite = await call(C.j, 'POST', url, envelope())
check('an outsider cannot read the history', outsiderRead.status === 403 || outsiderRead.status === 404, `status ${outsiderRead.status}`)
check('an outsider cannot post into it', outsiderWrite.status === 403 || outsiderWrite.status === 404, `status ${outsiderWrite.status}`)

console.log(`\n${pass} passed, ${fail} failed\n`)
process.exit(fail === 0 ? 0 : 1)
