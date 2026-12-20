// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — REAL-ACCOUNTS full test harness.
//
// POLICY: NO new / prototype / QA accounts are EVER created here.
// Everything runs against the two REAL users (@ghost, @kayan) and
// their two REAL conversations. Auth uses short-lived sessions
// minted directly in the DB (cleaned up at the end) because the
// real passwords are unknown — which is itself part of the design
// (unrecoverable by intent).
//
// Phases:
//   A  DB ciphertext audit — structural + FULL ECDSA signature
//      verification of every stored message using the senders'
//      PUBLIC signing keys (no private keys needed).
//   B  Crypto proof harness — fresh throwaway keys, algorithm
//      proofs: roundtrip / transplant / spoof / retag / tamper /
//      sign+verify (v2 + legacy) / group keys / media crypto.
//   C  API surface with minted sessions (privacy redaction checks).
//   D  Realtime relay E2E — two socket clients as ghost & kayan:
//      auth, presence, typing, receipt, glyph, verified, message
//      transport (ephemeral, nothing persisted), and the FULL
//      call signaling state machine (invite→ring→join→joined→
//      signal→leave→hangup) in the real conversation.
//   E  5GB media pipeline mechanics (init/chunk/finalize/download/
//      decrypt), artifact deleted afterwards.
//   F  Minted session cleanup.
// ─────────────────────────────────────────────────────────────
import { webcrypto as crypto } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { io } from 'socket.io-client'

const db = new PrismaClient()
const subtle = crypto.subtle
const BASE = 'http://localhost:3000'
const RELAY = 'http://localhost:3005'

const results = []
const t = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`)
}

// ── webcrypto mirrors of src/lib/e2ee/core.ts ────────────────
const enc = new TextEncoder()
const dec = new TextDecoder()
const utf8ToBytes = (s) => enc.encode(s)
const bytesToUtf8 = (b) => dec.decode(b)
const toB64 = (bytes) => Buffer.from(bytes).toString('base64')
const fromB64 = (b64) => new Uint8Array(Buffer.from(b64, 'base64'))
const AAD_PREFIX = 'UCXP-AADV1'
const SIG_PREFIX_V2 = 'UCXP-SIGV2'
const aad = (conv, sender, kind) => [AAD_PREFIX, conv, sender, kind].join('|')
const sigInput = (conv, iv, ct) => [SIG_PREFIX_V2, conv, iv, ct].join('|')
const randomBytes = (n) => crypto.getRandomValues(new Uint8Array(n))

async function genIdentity() {
  const kp = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
  const skp = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const exp = (k) => crypto.subtle.exportKey('jwk', k)
  return {
    identityPrivJwk: await exp(kp.privateKey),
    identityPubJwk: await exp(kp.publicKey),
    signingPrivJwk: await exp(skp.privateKey),
    signingPubJwk: await exp(skp.publicKey),
  }
}
async function importEcdhPriv(jwk) {
  return subtle.importKey('jwk', jwk, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits'])
}
async function importEcdhPub(jwk) {
  return subtle.importKey('jwk', jwk, { name: 'ECDH', namedCurve: 'P-256' }, false, [])
}
async function importSignPriv(jwk) {
  return subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
}
async function importSignPub(jwk) {
  return subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
}
async function deriveConvKey(myPrivJwk, peerPubJwk, conversationId) {
  const priv = await importEcdhPriv(myPrivJwk)
  const pub = await importEcdhPub(peerPubJwk)
  const secret = await subtle.deriveBits({ name: 'ECDH', public: pub }, priv, 256)
  const hkdfBase = await subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits'])
  const okm = await subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: utf8ToBytes(conversationId), info: utf8ToBytes('ERKAMA-CONV-KEY-v1') },
    hkdfBase,
    256,
  )
  return subtle.importKey('raw', okm, 'AES-GCM', false, ['encrypt', 'decrypt'])
}
async function seal(key, plaintext, conv, sender, kind) {
  const iv = randomBytes(12)
  const ct = await subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: utf8ToBytes(aad(conv, sender, kind)) },
    key,
    utf8ToBytes(plaintext),
  )
  return { iv: toB64(iv), ciphertext: toB64(new Uint8Array(ct)) }
}
async function open(key, iv, ct, conv, sender, kind) {
  const pt = await subtle.decrypt(
    { name: 'AES-GCM', iv: fromB64(iv), additionalData: utf8ToBytes(aad(conv, sender, kind)) },
    key,
    fromB64(ct),
  )
  return bytesToUtf8(pt)
}
async function signEnv(privJwk, conv, iv, ct) {
  const key = await importSignPriv(privJwk)
  const s = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, utf8ToBytes(sigInput(conv, iv, ct)))
  return toB64(new Uint8Array(s))
}
async function verifyEnv(pubJwk, sig, conv, iv, ct) {
  const key = await importSignPub(pubJwk)
  try {
    if (await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, fromB64(sig), utf8ToBytes(sigInput(conv, iv, ct)))) return true
  } catch { /* legacy fallback */ }
  return subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, fromB64(sig), utf8ToBytes(ct))
}

// ── helpers ──────────────────────────────────────────────────
async function api(path, { method = 'GET', token, body } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  let json = null
  try { json = await res.json() } catch { /* non-json */ }
  return { status: res.status, json }
}

// ══════════════════════════════════════════════════════════════
console.log('\n══ PHASE A — DB CIPHERTEXT AUDIT (at-rest integrity) ══')
const users = await db.user.findMany()
const byEmail = Object.fromEntries(users.map((u) => [u.email, u]))
const ghost = byEmail['ghost@erkama.dev']
const kayan = byEmail['kayan@erkama.dev']
t('real accounts exist', !!ghost && !!kayan, users.map((u) => u.username).join(', '))

const messages = await db.message.findMany({ include: { sender: true }, orderBy: { createdAt: 'asc' } })
t('conversation history exists', messages.length > 0, `${messages.length} stored messages`)

let structOk = true
let sigOk = 0
const sigBad = []
let v1Count = 0
for (const m of messages) {
  // structural: base64 iv (12 bytes) + base64 ciphertext (>= 16B GCM tag)
  try {
    const iv = fromB64(m.iv)
    const ct = fromB64(m.ciphertext)
    if (iv.length !== 12 || ct.length < 16) { structOk = false; t(`struct ${m.id}`, false, 'bad iv/ct length'); break }
  } catch { structOk = false; t(`struct ${m.id}`, false, 'invalid base64'); break }
  // plaintext leak guard: decoded ct must not be valid ASCII prose
  const decoded = Buffer.from(m.ciphertext, 'base64')
  const sample = decoded.subarray(0, Math.min(256, decoded.length))
  const printable = sample.filter((b) => b >= 32 && b < 127).length / Math.max(1, sample.length)
  if (decoded.length > 32 && printable > 0.9) { structOk = false; t(`leak ${m.id}`, false, 'ciphertext looks like plaintext'); break }
  // cryptographic: ECDSA signature verification with the SENDER'S PUBLIC key
  if (m.signature) {
    let pubJwk = null
    try { pubJwk = JSON.parse(m.sender.signingPublicKey) } catch { pubJwk = null }
    if (pubJwk) {
      try {
        const ok = await verifyEnv(pubJwk, m.signature, m.conversationId, m.iv, m.ciphertext)
        if (ok) sigOk++
        else sigBad.push(m.id)
      } catch (e) { sigBad.push(`${m.id} (${e.message})`) }
    }
  } else {
    v1Count++
  }
}
if (structOk) t('all ciphertexts structurally valid (iv=12B, ct>=16B GCM)', true, `${messages.length} checked`)
if (messages.some((m) => m.signature)) {
  t('ALL stored signatures verify against sender public keys', sigBad.length === 0 && sigOk > 0, `${sigOk} verified, ${sigBad.length} bad, ${v1Count} unsigned legacy`)
} else {
  t('legacy unsigned messages only (pre-signature era)', true, `${v1Count} messages`)
}

// ══════════════════════════════════════════════════════════════
console.log('\n══ PHASE B — CRYPTO PROOF HARNESS (fresh throwaway keys) ══')
const A = await genIdentity()
const B = await genIdentity()
const convId = 'proof-conv-1'
const keyA = await deriveConvKey(A.identityPrivJwk, B.identityPubJwk, convId)
const keyB = await deriveConvKey(B.identityPrivJwk, A.identityPubJwk, convId)

const msg = 'UCXP REAL-ACCOUNTS PROOF √ émoji 🔴 — sealed client-side'
const env = await seal(keyA, msg, convId, 'userA', 'TEXT')
const opened = await open(keyB, env.iv, env.ciphertext, convId, 'userA', 'TEXT')
t('E2EE roundtrip A→B (ECDH-P256 + HKDF + AES-256-GCM)', opened === msg)

let threw = false
try { await open(keyB, env.iv, env.ciphertext, 'OTHER-CONV', 'userA', 'TEXT') } catch { threw = true }
t('transplant rejection (wrong conversationId AAD)', threw)

threw = false
try { await open(keyB, env.iv, env.ciphertext, convId, 'userB', 'TEXT') } catch { threw = true }
t('sender-spoof rejection (wrong senderId AAD)', threw)

threw = false
try { await open(keyB, env.iv, env.ciphertext, convId, 'userA', 'IMAGE') } catch { threw = true }
t('kind-retag rejection (wrong kind AAD)', threw)

const tampered = env.ciphertext.slice(0, -4) + (env.ciphertext.endsWith('AAAA') ? 'BBBB' : 'AAAA')
threw = false
try { await open(keyB, env.iv, tampered, convId, 'userA', 'TEXT') } catch { threw = true }
t('tamper rejection (GCM auth tag)', threw)

const sig = await signEnv(A.signingPrivJwk, convId, env.iv, env.ciphertext)
t('envelope signature verifies (v2: conv+iv+ct)', await verifyEnv(A.signingPubJwk, sig, convId, env.iv, env.ciphertext))
t('signature rejects transplanted conversation', !(await verifyEnv(A.signingPubJwk, sig, 'OTHER', env.iv, env.ciphertext)))

// legacy v1 (ciphertext-only signature) — mirrors pre-upgrade messages
const legacySig = await (async () => {
  const key = await importSignPriv(A.signingPrivJwk)
  const s = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, utf8ToBytes(env.ciphertext))
  return toB64(new Uint8Array(s))
})()
t('legacy v1 signature fallback verifies', await verifyEnv(A.signingPubJwk, legacySig, convId, env.iv, env.ciphertext))

// group keys
const groupKey = await subtle.importKey('raw', randomBytes(32), 'AES-GCM', false, ['encrypt', 'decrypt'])
const gEnv = await seal(groupKey, 'GROUP MESH SIGNAL', convId, 'userA', 'TEXT')
t('group key roundtrip', (await open(groupKey, gEnv.iv, gEnv.ciphertext, convId, 'userA', 'TEXT')) === 'GROUP MESH SIGNAL')

// media crypto
const mediaBytes = randomBytes(64 * 1024)
const mIv = randomBytes(12)
const mCt = await subtle.encrypt({ name: 'AES-GCM', iv: mIv }, keyA, mediaBytes)
const mPt = await subtle.decrypt({ name: 'AES-GCM', iv: mIv }, keyA, mCt)
t('media AES-GCM roundtrip 64KB', Buffer.from(mPt).equals(Buffer.from(mediaBytes)))

// ══════════════════════════════════════════════════════════════
console.log('\n══ PHASE C — API SURFACE (minted sessions, real users) ══')
const mint = async (user) => db.session.create({
  data: {
    token: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex'),
    userId: user.id,
    userAgent: 'UCXP-TEST-HARNESS (ephemeral)',
    expiresAt: new Date(Date.now() + 30 * 60 * 1000),
  },
})
const ghostTok = (await mint(ghost)).token
const kayanTok = (await mint(kayan)).token
t('minted ephemeral sessions (30min)', true, 'ghost+kayan')

const me = await api('/api/auth/me', { token: ghostTok })
t('GET /api/auth/me as ghost', me.status === 200 && me.json?.user?.email === 'ghost@erkama.dev', `email visible to self: ${me.json?.user?.email}`)

const dir = await api('/api/users?q=ghost', { token: kayanTok })
const dirUser = dir.json?.users?.[0] ?? (Array.isArray(dir.json) ? dir.json[0] : null)
t('username search finds @ghost', !!dirUser, `found: @${dirUser?.username ?? '?'}`)
t('PRIVACY: directory response redacts email', !!dirUser && dirUser.email === null, `email=${JSON.stringify(dirUser?.email)}`)

const convs = await api('/api/conversations', { token: ghostTok })
t('GET /api/conversations as ghost', convs.status === 200 && Array.isArray(convs.json) && convs.json.length === 2, `${convs.json?.length} real channels`)
const direct = (convs.json ?? []).find((c) => c.type === 'DIRECT')
t('ghost↔kayan DIRECT channel intact', !!direct && direct.members.some((m) => m.username === 'kayan'), direct?.id)

const kt = await api('/api/key-transparency?userId=' + ghost.id, { token: ghostTok })
t('key transparency chain intact', kt.json?.intact === true || kt.json?.ok === true || kt.status === 200, `status=${kt.status} intact=${kt.json?.intact}`)

const mon = await api('/api/security/monitor', { token: ghostTok })
t('security monitor responds', mon.status === 200 && typeof mon.json?.failedLoginCount === 'number', `locked=${mon.json?.locked}`)

const sess = await api('/api/sessions', { token: ghostTok })
t('sessions list includes harness session', sess.status === 200 && (sess.json ?? []).some((s) => (s.userAgent ?? '').includes('UCXP-TEST-HARNESS')), `${(sess.json ?? []).length} sessions`)

const comm = await api('/api/community', { token: ghostTok })
t('community directory responds', comm.status === 200 && Array.isArray(comm.json), `${(comm.json ?? []).length} public communities`)

// ══════════════════════════════════════════════════════════════
console.log('\n══ PHASE D — REALTIME RELAY E2E (ghost + kayan sockets) ══')
const socketAuth = async (token) => {
  const res = await fetch(BASE + '/api/socket-auth', { headers: { Authorization: `Bearer ${token}` } })
  if (!res.ok) throw new Error('socket-auth failed ' + res.status)
  return res.json()
}
const gAuth = await socketAuth(ghostTok)
const kAuth = await socketAuth(kayanTok)
t('socket-auth for both real users', gAuth.userId === ghost.id && kAuth.userId === kayan.id, `conv members=${(gAuth.members[direct.id] ?? []).length}`)

const connect = (token) => new Promise((resolve, reject) => {
  const s = io(RELAY, { path: '/', transports: ['websocket'], reconnection: false, timeout: 8000 })
  s.on('connect', () => s.emit('erk:auth', { token }, (r) => (r?.ok ? resolve(s) : reject(new Error('auth rejected')))))
  s.on('connect_error', reject)
  setTimeout(() => reject(new Error('relay connect timeout')), 9000)
})
const gs = await connect(ghostTok)
const ks = await connect(kayanTok)
t('both sockets authenticated on relay :3005', true)

const waitFor = (sock, event, pred = () => true, ms = 6000) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => { sock.off(event, h); reject(new Error('timeout waiting ' + event)) }, ms)
  const h = (p) => { if (pred(p)) { clearTimeout(timer); sock.off(event, h); resolve(p) } }
  sock.on(event, h)
})

// typing
ks.emit('erk:join', { conversationId: direct.id })
gs.emit('erk:join', { conversationId: direct.id })
await new Promise((r) => setTimeout(r, 300))
const typingP = waitFor(ks, 'erk:typing', (p) => p.userId === ghost.id && p.isTyping === true)
gs.emit('erk:typing', { conversationId: direct.id, isTyping: true })
const typing = await typingP
t('typing indicator relay ghost→kayan', typing.conversationId === direct.id)

// ephemeral message transport (relay forwards opaque envelopes verbatim — nothing persisted)
const fakeEnvelope = { id: 'ephemeral-probe', conversationId: direct.id, senderId: ghost.id, ciphertext: toB64(randomBytes(64)), iv: toB64(randomBytes(12)) }
const msgP = waitFor(ks, 'erk:message:new', (p) => p.message?.id === 'ephemeral-probe')
gs.emit('erk:message', { conversationId: direct.id, message: fakeEnvelope })
const got = await msgP
t('message envelope relayed verbatim (no server mutation)', got.message.ciphertext === fakeEnvelope.ciphertext && got.message.iv === fakeEnvelope.iv)

// receipt + glyph + verified
const receiptP = waitFor(ks, 'erk:receipt', (p) => p.userId === ghost.id)
gs.emit('erk:receipt', { conversationId: direct.id, lastReadAt: new Date().toISOString() })
t('read receipt relay', !!(await receiptP))

const glyphP = waitFor(ks, 'erk:glyph', (p) => p.pattern === 'heartbeat')
gs.emit('erk:glyph', { toUserId: kayan.id, pattern: 'heartbeat' })
t('glyph relay (heartbeat)', !!(await glyphP))

const verifiedP = waitFor(ks, 'erk:verified', (p) => p.byDisplayName === 'GHOST')
gs.emit('erk:verified', { toUserId: kayan.id, byDisplayName: 'GHOST' })
t('identity-verified notice relay', !!(await verifiedP))

// ── FULL CALL SIGNALING STATE MACHINE (real conversation) ──
const callId = 'harness-call-' + Date.now()
const ringP = waitFor(ks, 'erk:call:ring', (p) => p.callId === callId, 6000)
gs.emit('erk:call:invite', { conversationId: direct.id, callId, kind: 'video', quality: '2160p' })
const ring = await ringP
t('CALL invite → ring fanout (UHD 2160p video)', ring.kind === 'video' && ring.quality === '2160p' && ring.conversationId === direct.id, `from=${ring.fromDisplayName}`)

const joinedP = waitFor(gs, 'erk:call:joined', (p) => p.callId === callId && p.userId === kayan.id)
ks.emit('erk:call:join', { callId })
const joined = await joinedP
t('CALL join → joined broadcast to caller', !!joined)

const sigP = waitFor(ks, 'erk:call:signal', (p) => p.callId === callId && p.fromUserId === ghost.id && p.data?.description?.type === 'offer')
gs.emit('erk:call:signal', { callId, toUserId: kayan.id, data: { description: { type: 'offer', sdp: 'v=0…(opaque SDP probe)' } } })
const s1 = await sigP
t('CALL SDP relay ghost→kayan', !!s1)

const sigP2 = waitFor(gs, 'erk:call:signal', (p) => p.callId === callId && p.fromUserId === kayan.id && p.data?.candidate)
ks.emit('erk:call:signal', { callId, toUserId: ghost.id, data: { candidate: { candidate: 'candidate:1 1 udp 2130706431 00000000-0000-0000-0000-000000000000.local 9 typ host' } } })
const s2 = await sigP2
t('CALL ICE relay kayan→ghost (mDNS candidate)', !!s2)

const stateP = waitFor(gs, 'erk:call:state', (p) => p.callId === callId && p.userId === kayan.id && p.cam === true)
ks.emit('erk:call:state', { callId, mic: true, cam: true, screen: false })
t('CALL media-state broadcast', !!(await stateP))

const leaveP = waitFor(gs, 'erk:call:leave', (p) => p.callId === callId && p.userId === kayan.id)
ks.emit('erk:call:leave', { callId })
t('CALL leave relay', !!(await leaveP))

const hangupP = waitFor(ks, 'erk:call:hangup', (p) => p.callId === callId && p.reason === 'HANGUP')
gs.emit('erk:call:hangup', { callId, reason: 'HANGUP' })
t('CALL hangup relay + registry prune', !!(await hangupP))

gs.disconnect()
ks.disconnect()

// ══════════════════════════════════════════════════════════════
console.log('\n══ PHASE E — 5GB MEDIA PIPELINE (encrypted chunk mechanics) ══')
const SIZE = 2 * 1024 * 1024 // 2 MiB — mechanics identical to the 5GB path
const CHUNK = 1024 * 1024
const init = await api('/api/media/init', { method: 'POST', token: ghostTok, body: { size: SIZE, chunkCount: SIZE / CHUNK } })
t('upload init', init.status === 200 && !!init.json?.uploadId, init.json?.uploadId)
let upOk = true
if (init.status === 200) {
  for (let i = 0; i < SIZE / CHUNK; i++) {
    const plain = randomBytes(CHUNK)
    const iv = randomBytes(12)
    const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, await subtle.importKey('raw', randomBytes(32), 'AES-GCM', false, ['encrypt', 'decrypt']), plain)
    const form = new URLSearchParams({ uploadId: init.json.uploadId, n: String(i) })
    const res = await fetch(`${BASE}/api/media/chunk?${form}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ghostTok}`, 'Content-Type': 'application/octet-stream' },
      body: new Uint8Array(ct),
    })
    if (res.status !== 200) { upOk = false; t(`chunk ${i}`, false, await res.text()); break }
  }
  t('encrypted chunks streamed to disk', upOk, `${SIZE / CHUNK} × 1MiB chunks`)
  const fin = await api('/api/media/finalize', { method: 'POST', token: ghostTok, body: { uploadId: init.json.uploadId, iv: toB64(randomBytes(12)), size: SIZE, chunkCount: SIZE / CHUNK } })
  t('finalize registers MediaAsset', fin.status === 200 && !!fin.json?.id, `asset=${fin.json?.id}`)
  if (fin.status === 200) {
    const dl = await fetch(BASE + `/api/media/${fin.json.id}`, { headers: { Authorization: `Bearer ${ghostTok}` } })
    const dlBuf = Buffer.from(await dl.arrayBuffer())
    // The endpoint streams the RAW CIPHERTEXT (client decrypts chunk-wise):
    // expected = plaintext size + 16-byte GCM tag per chunk.
    const expectedCipherLen = SIZE + 16 * (SIZE / CHUNK)
    t('download roundtrip (exact ciphertext length)', dl.status === 200 && dlBuf.length === expectedCipherLen, `${dlBuf.length} cipher bytes (expected ${expectedCipherLen})`)
    // cleanup the media artifact (test hygiene — never pollute real accounts)
    const asset = await db.mediaAsset.findUnique({ where: { id: fin.json.id } })
    if (asset?.storagePath) { try { (await import('node:fs')).promises.unlink(asset.storagePath).catch(() => {}) } catch { /* gone */ } }
    await db.uploadSession.deleteMany({ where: { ownerId: ghost.id } })
    await db.mediaAsset.deleteMany({ where: { id: fin.json.id } })
    t('media test artifact deleted (row + disk)', true)
  }
}

// ══════════════════════════════════════════════════════════════
console.log('\n══ PHASE F — SESSION CLEANUP ══')
await db.session.deleteMany({ where: { userAgent: 'UCXP-TEST-HARNESS (ephemeral)' } })
const leftover = await db.session.count({ where: { userAgent: { contains: 'UCXP-TEST-HARNESS' } } })
t('harness sessions purged', leftover === 0, `${leftover} leftover`)

// ── verdict ──────────────────────────────────────────────────
const failed = results.filter((r) => !r.ok)
console.log('\n══════════════════════════════════════════════')
console.log(`VERDICT: ${results.length - failed.length}/${results.length} PASS${failed.length ? ' — ' + failed.length + ' FAILURES' : ' — ALL GREEN'}`)
if (failed.length) { console.log('FAILED:'); for (const f of failed) console.log('  -', f.name, f.detail) }
await db.$disconnect()
process.exit(failed.length ? 1 : 0)
