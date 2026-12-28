#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────
// TEAM CALL signaling test — the full server-side chain team
// calls depend on:
//
//   1. team signup (manager) → provision second member → channel
//   2. HMAC relay token for BOTH members (/api/team/relay-token)
//   3. /api/socket-auth resolves the relay token to a TEAM identity
//      (the relay fallback — no relay changes needed)
//   4. invite in a TEAM channel → ring reaches the other member
//      through the shared relay, join fans back, SDP relays both ways
//
// Spawns its own relay pointed at BASE_URL. Creates a throwaway
// team + members tagged with a run id; safe to re-run.
//   BASE_URL=http://127.0.0.1:3000 node tests/team-call-relay.mjs
// ─────────────────────────────────────────────────────────────
import { spawn } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import crypto from 'node:crypto'
import { io } from 'socket.io-client'

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:3000'
const RELAY_PORT = Number(process.env.TEST_RELAY_PORT || 3109)
const RELAY_URL = `http://127.0.0.1:${RELAY_PORT}`
const TIMEOUT = 12_000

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
    /* non-json */
  }
  return { status: res.status, json }
}

function waitFor(socket, event, ms = TIMEOUT) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      socket.off(event)
      resolve(null)
    }, ms)
    socket.once(event, (payload) => {
      clearTimeout(timer)
      resolve(payload ?? true)
    })
  })
}

async function teamAuthSocket(token, label, registerBeforeAuth) {
  const socket = io(RELAY_URL, {
    transports: ['websocket', 'polling'],
    forceNew: true,
    reconnection: false,
    timeout: TIMEOUT,
  })
  if (registerBeforeAuth) registerBeforeAuth(socket)
  const connected = await waitFor(socket, 'connect')
  if (!connected) {
    socket.close()
    throw new Error(`${label}: relay unreachable`)
  }
  socket.emit('erk:auth', { token })
  const ok = await Promise.race([
    waitFor(socket, 'erk:auth:ok'),
    waitFor(socket, 'erk:auth:error').then((d) => null),
  ])
  if (!ok) {
    socket.close()
    throw new Error(`${label}: auth rejected`)
  }
  return socket
}

// ── spawn a private relay ─────────────────────────────────────
const tmpDir = '/tmp/ucxp-team-call-test-relay'
mkdirSync(tmpDir, { recursive: true })
const relay = spawn('bun', ['mini-services/erkama-realtime/index.ts'], {
  cwd: join(import.meta.dirname, '..'),
  env: {
    ...process.env,
    UCXP_REALTIME_PORT: String(RELAY_PORT),
    UCXP_APP_ORIGIN: BASE.replace(/\/$/, ''),
    UCXP_REVOKE_TOKEN: 'team-call-test-token',
    HOME: tmpDir,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
})
let relayLog = ''
relay.stdout.on('data', (d) => (relayLog += d))
relay.stderr.on('data', (d) => (relayLog += d))
const relayUp = await new Promise((resolve) => {
  const t0 = Date.now()
  const tick = setInterval(() => {
    if (relayLog.includes('listening on')) {
      clearInterval(tick)
      resolve(true)
    } else if (Date.now() - t0 > 15_000 || relay.exitCode !== null) {
      clearInterval(tick)
      resolve(false)
    }
  }, 150)
})
if (!relayUp) {
  console.error('relay failed to start:\n' + relayLog.slice(-800))
  process.exit(2)
}

try {
  const RUN = Math.random().toString(36).slice(2, 8)
  const slug = `callteam${Math.random().toString(36).slice(2, 8)}`

  // 1. Manager + workspace
  const mgr = jar()
  const mgrSignup = await call(mgr, 'POST', '/api/team/auth/signup', {
    teamName: 'Call Test Team',
    slug,
    username: 'manager',
    displayName: 'Call Manager',
    password: 'TeamCallPass1!',
  })
  check('team signup (manager)', mgrSignup.status === 200 || mgrSignup.status === 201, `status ${mgrSignup.status}`)

  // 2. Provision + activate a second member
  const prov = await call(mgr, 'POST', '/api/team/members', {
    username: 'alice',
    displayName: 'Alice Member',
    password: 'AlicePass2026!!',
    activate: true,
  })
  const memberInfo = prov.json?.member ?? null
  check('provision member alice', prov.status === 200 && !!memberInfo?.id, `status ${prov.status}`)

  // 3. Alice signs in
  const alice = jar()
  const aliceIn = await call(alice, 'POST', '/api/team/auth/signin', {
    handle: `alice@${slug}`,
    password: 'AlicePass2026!!',
  })
  check('member signin', aliceIn.status === 200, `status ${aliceIn.status}`)

  // 4. Manager creates a channel; manager + alice join
  const conv = await call(mgr, 'POST', '/api/team/conversations', { name: 'ops' })
  const convId = conv.json?.conversation?.id
  check('create channel', conv.status === 200 && !!convId, `status ${conv.status}`)
  if (convId && memberInfo?.id) {
    const added = await call(mgr, 'POST', `/api/team/conversations/${convId}/members`, {
      memberId: memberInfo.id,
    })
    check('add alice to channel', added.status === 200 || added.status === 201, `status ${added.status}`)
  }

  // 5. Relay tokens for both
  const mgrTok = await call(mgr, 'GET', '/api/team/relay-token')
  const aliceTok = await call(alice, 'GET', '/api/team/relay-token')
  check('manager relay token', mgrTok.status === 200 && !!mgrTok.json?.token, `status ${mgrTok.status}`)
  check('alice relay token', aliceTok.status === 200 && !!aliceTok.json?.token, `status ${aliceTok.status}`)

  // 6. /api/socket-auth resolves team identities via the Bearer fallback
  const mgrAuth = await fetch(BASE + '/api/socket-auth', {
    headers: { authorization: `Bearer ${mgrTok.json?.token ?? ''}` },
  }).then((r) => r.json().catch(() => null))
  const aliceAuth = await fetch(BASE + '/api/socket-auth', {
    headers: { authorization: `Bearer ${aliceTok.json?.token ?? ''}` },
  }).then((r) => r.json().catch(() => null))
  check(
    'socket-auth resolves manager team identity',
    !!mgrAuth?.userId && Array.isArray(mgrAuth?.conversationIds) && mgrAuth.conversationIds.includes(convId ?? 'x'),
    mgrAuth ? `convs=${mgrAuth.conversationIds?.length}` : 'no response',
  )
  check(
    'socket-auth resolves alice team identity + member map',
    !!aliceAuth?.userId && (aliceAuth.members?.[convId] ?? []).length === 2,
    aliceAuth ? `members=${(aliceAuth.members?.[convId] ?? []).length}` : 'no response',
  )
  // Tokens must NOT resolve as personal accounts (isolation): a malformed
  // bearer token still 401s.
  const badAuth = await fetch(BASE + '/api/socket-auth', {
    headers: { authorization: 'Bearer not-a-real-token' },
  })
  check('garbage token still rejected', badAuth.status === 401, `status ${badAuth.status}`)

  // 7. Relay-level team call: invite → ring → join → SDP relay
  const sockMgr = await teamAuthSocket(mgrTok.json?.token ?? '', 'manager')
  const sockAlice = await teamAuthSocket(aliceTok.json?.token ?? '', 'alice')
  check('relay auth both team members', true)

  const callId = crypto.randomUUID()
  const ringP = waitFor(sockAlice, 'erk:call:ring', 8000)
  sockMgr.emit('erk:call:invite', { conversationId: convId, callId, kind: 'audio', quality: '1080p' })
  const ring = await ringP
  check(
    'TEAM ring delivered through the shared relay',
    !!ring && (ring.callId ?? ring === true) === callId,
    ring ? `callId=${ring.callId}` : 'no ring in 8s',
  )

  const joinedP = waitFor(sockMgr, 'erk:call:joined', 8000)
  sockAlice.emit('erk:call:join', { callId })
  const joined = await joinedP
  check(
    'TEAM join fanned back to the caller',
    !!joined && (joined.userId ?? joined === true) === aliceAuth?.userId,
    joined ? `userId=${joined.userId}` : 'no join in 8s',
  )

  const offerP = waitFor(sockAlice, 'erk:call:signal', 8000)
  sockMgr.emit('erk:call:signal', {
    callId,
    toUserId: aliceAuth?.userId,
    data: { description: { type: 'offer', sdp: 'v=0-team-offer' } },
  })
  const offer = await offerP
  check(
    'TEAM SDP offer relayed',
    !!offer && offer.data?.description?.sdp === 'v=0-team-offer',
    offer ? 'got description' : 'no signal in 8s',
  )

  sockMgr.emit('erk:call:hangup', { callId, reason: 'TEAM TEST END' })
  sockMgr.close()
  sockAlice.close()

  // Throwaway-team cleanup: the signup above writes into the app's real
  // database (the relay resolves through it), so the run-tagged team is
  // disbanded here — repeated runs must not accumulate rows.
  try {
    const { PrismaClient } = await import('@prisma/client')
    const db = new PrismaClient()
    const team = await db.team.findUnique({ where: { slug } })
    if (team) {
      await db.teamKeyWrap.deleteMany({ where: { teamId: team.id } })
      await db.teamMessage.deleteMany({ where: { teamId: team.id } })
      for (const c of await db.teamConversation.findMany({ where: { teamId: team.id }, select: { id: true } })) {
        await db.teamConversationMember.deleteMany({ where: { conversationId: c.id } })
      }
      await db.teamConversation.deleteMany({ where: { teamId: team.id } })
      await db.teamAudit.deleteMany({ where: { teamId: team.id } })
      await db.teamSession.deleteMany({ where: { teamId: team.id } })
      await db.teamMember.deleteMany({ where: { teamId: team.id } })
      await db.team.delete({ where: { id: team.id } })
      console.log(`  ok   throwaway team ${slug} disbanded (DB cleanup)`)
    }
  } catch (err) {
    console.log(`  note team cleanup skipped — ${err instanceof Error ? err.message : err}`)
  }
} catch (err) {
  fail++
  console.log(`  FAIL harness — ${err.message}`)
} finally {
  relay.kill('SIGTERM')
  try {
    rmSync(tmpDir, { recursive: true, force: true })
  } catch {
    /* windows-style lock — irrelevant here */
  }
}

console.log(`\n${pass} passed, ${fail} failed\n`)
if (fail > 0) {
  console.log('── relay log tail ──')
  console.log(relayLog.split('\n').slice(-25).join('\n'))
}
process.exit(fail > 0 ? 1 : 0)
