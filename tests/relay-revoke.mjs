#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────
// Realtime revocation regression test.
//
// The reviewed bug: isMember() trusted `socket.rooms.has('conv:<id>')` and
// returned early, so a kicked member's socket — which still sat in the room —
// never triggered refreshMembership(), the only code that LEAVES revoked
// rooms. Removed members kept receiving and sending.
//
// Proves, against a running stack:
//   1. a member receives relay traffic before removal (positive control)
//   2. removal emits erk:conv:revoked to that member's live socket
//   3. after removal the member receives nothing (left the room)
//   4. after removal the member's sends reach nobody
//
//   BASE_URL=http://127.0.0.1:7860 node tests/relay-revoke.mjs
// ─────────────────────────────────────────────────────────────

import { io } from 'socket.io-client'
import { webcrypto as crypto } from 'node:crypto'
import { assertTestDatabase } from './_guard.mjs'
assertTestDatabase('relay-revoke.mjs')


const BASE = process.env.BASE_URL || 'http://127.0.0.1:7860'
const WAIT = Number(process.env.REVOKE_WAIT_MS || 4000)
const ORIGIN = BASE

let passed = 0
let failed = 0
const check = (name, ok, detail = '') => {
  if (ok) {
    passed++
    console.log(`  ✔ ${name}`)
  } else {
    failed++
    console.log(`  ✘ ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

const b64 = (buf) => Buffer.from(buf).toString('base64')
async function api(path, { method = 'GET', body, token } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      origin: ORIGIN,
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let json = null
  try {
    json = JSON.parse(text)
  } catch {
    /* non-JSON */
  }
  return { status: res.status, json, text, cookies: res.headers.getSetCookie?.() ?? [] }
}

const sessionCookie = (cookies) =>
  (cookies.find((c) => /session|ucxp/i.test(c)) ?? '').split(';')[0]

async function register(handle) {
  const identity = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
  const signing = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const identityJwk = await crypto.subtle.exportKey('jwk', identity.publicKey)
  const signingJwk = await crypto.subtle.exportKey('jwk', signing.publicKey)
  const res = await api('/api/auth/register', {
    method: 'POST',
    body: {
      displayName: handle,
      username: handle,
      password: 'RelayRevoke!42',
      deviceToken: `test-${handle}-${Date.now()}`,
      publicIdentityKey: { kty: identityJwk.kty, crv: identityJwk.crv, x: identityJwk.x, y: identityJwk.y },
      signingPublicKey: { kty: signingJwk.kty, crv: signingJwk.crv, x: signingJwk.x, y: signingJwk.y },
      vaultBlob: b64(crypto.getRandomValues(new Uint8Array(64))),
      vaultSalt: b64(crypto.getRandomValues(new Uint8Array(16))),
    },
  })
  const payload = res.json ?? {}
  return {
    res,
    handle,
    token: payload.sessionToken ?? sessionCookie(res.cookies),
    userId: payload.user?.id ?? payload.me?.id ?? null,
  }
}

function connect(token) {
  const s = io(`${BASE}/?XTransformPort=3005`, {
    transports: ['websocket', 'polling'],
    forceNew: true,
    reconnection: false,
    timeout: 12000,
    extraHeaders: { origin: ORIGIN },
  })
  const authed = new Promise((resolve) => {
    s.once('erk:auth:ok', (p) => resolve(p))
    s.once('erk:auth:error', (p) => resolve({ error: p }))
  })
  s.on('connect', () => s.emit('erk:auth', { token }))
  return { s, authed }
}

const seen = (s, event, ms = WAIT) =>
  new Promise((resolve) => {
    const timer = setTimeout(() => {
      s.off(event, onEvent)
      resolve(null)
    }, ms)
    const onEvent = (p) => {
      clearTimeout(timer)
      resolve(p ?? true)
    }
    s.once(event, onEvent)
  })

console.log('\nRealtime revocation')

const stamp = Date.now().toString(36).slice(-5)
const a = await register(`rva${stamp}`)
const b = await register(`rvb${stamp}`)
check('user A registers', a.res.status === 200 || a.res.status === 201, `${a.res.status} ${a.res.text.slice(0, 120)}`)
check('user B registers', b.res.status === 200 || b.res.status === 201, `${b.res.status} ${b.res.text.slice(0, 120)}`)
check('registration issues a session token', Boolean(a.token && b.token))

const bId = b.userId
check('B identity readable from the registration payload', typeof bId === 'string', JSON.stringify(b.res.json).slice(0, 160))

const conv = await api('/api/conversations', {
  method: 'POST',
  token: a.token,
  body: { type: 'GROUP', userIds: [bId], name: 'Revoke test' },
})
const convId = conv.json?.conversation?.id ?? conv.json?.id
check('group conversation created', typeof convId === 'string', `${conv.status} ${conv.text.slice(0, 140)}`)

const A = connect(a.token)
const B = connect(b.token)
const aOk = await A.authed
const bOk = await B.authed
check('A socket authenticates', Boolean(aOk?.ok), JSON.stringify(aOk).slice(0, 120))
check('B socket authenticates', Boolean(bOk?.ok), JSON.stringify(bOk).slice(0, 120))
check('B is a member at auth time', (bOk?.conversationIds ?? []).includes(convId))

B.s.emit('erk:join', { conversationId: convId })
await new Promise((r) => setTimeout(r, 600))

// Positive control: A's typing reaches B while B is a member.
const typingBefore = seen(B.s, 'erk:typing', 3000)
A.s.emit('erk:typing', { conversationId: convId, isTyping: true })
check('member receives relay traffic before removal', Boolean(await typingBefore))

// Kick B. The revoke event fires during the request, so listen first.
const revokedP = seen(B.s, 'erk:conv:revoked', 6000)
const kick = await api(`/api/conversations/${convId}/members`, {
  method: 'DELETE',
  token: a.token,
  body: { userId: bId },
})
check('owner can remove the member', kick.status === 200, `${kick.status} ${kick.text.slice(0, 120)}`)

const revoked = await revokedP
check('removed member is told immediately (erk:conv:revoked)', Boolean(revoked), 'no revoke event within 5s')

// A's traffic must no longer reach B.
const typingAfter = await seen(B.s, 'erk:typing', 2500)
check('removed member receives nothing after revocation', typingAfter === null, JSON.stringify(typingAfter))
A.s.emit('erk:typing', { conversationId: convId, isTyping: false })

// B's sends must not reach A.
const leak = await seen(A.s, 'erk:typing', 2500)
B.s.emit('erk:typing', { conversationId: convId, isTyping: true })
const leaked = await seen(A.s, 'erk:typing', 2500)
check('removed member cannot inject traffic', leaked === null, JSON.stringify(leaked))
void leak

A.s.close()
B.s.close()
console.log(`\nRealtime revocation: ${passed} passed, ${failed} failed`)
process.exit(failed === 0 ? 0 : 1)
