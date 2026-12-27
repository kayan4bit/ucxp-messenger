// Dynamic version: pick any DIRECT conversation between two existing users.
import { webcrypto as crypto } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { io } from 'socket.io-client'

const db = new PrismaClient()
const RELAY = 'http://localhost:3005'
const results = []
const t = (name, ok, detail = '') => {
  results.push({ name, ok })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`)
}
const waitFor = (sock, ev, filter = () => true, ms = 6000) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => { sock.off(ev, h); reject(new Error('timeout ' + ev)) }, ms)
    const h = (p) => { if (filter(p)) { clearTimeout(timer); sock.off(ev, h); resolve(p) } }
    sock.on(ev, h)
  })

async function main() {
  const convs = await db.conversation.findMany({ where: { type: 'DIRECT' }, include: { members: true }, take: 20 })
  let a, b, direct
  for (const c of convs) {
    if (c.members.length === 2) { direct = c; break }
  }
  if (!direct) throw new Error('no DIRECT conversation found')
  a = direct.members[0].userId
  b = direct.members[1].userId
  console.log('probe conv', direct.id, a, b)

  const token = () => 'minted-' + crypto.randomUUID().replace(/-/g, '')
  const tokA = token(); const tokB = token()
  const sA = await db.session.create({ data: { userId: a, token: tokA, userAgent: 'call-probe-a', expiresAt: new Date(Date.now() + 600_000) } })
  const sB = await db.session.create({ data: { userId: b, token: tokB, userAgent: 'call-probe-b', expiresAt: new Date(Date.now() + 600_000) } })

  const sa = io(RELAY, { transports: ['websocket'] })
  const sb = io(RELAY, { transports: ['websocket'] })
  await Promise.all([waitFor(sa, 'connect', () => true, 8000), waitFor(sb, 'connect', () => true, 8000)])
  sa.emit('erk:auth', { token: tokA }); sb.emit('erk:auth', { token: tokB })
  await waitFor(sa, 'erk:auth:ok', () => true, 6000); t('relay auth (A)', true)
  await waitFor(sb, 'erk:auth:ok', () => true, 6000); t('relay auth (B)', true)

  const callId = 'probe-' + crypto.randomUUID().slice(0, 8)
  const ringP = waitFor(sb, 'erk:call:ring', (p) => p.callId === callId, 6000)
  sa.emit('erk:call:invite', { conversationId: direct.id, callId, kind: 'audio', quality: '1080p' })
  const ring = await ringP
  t('CALL invite → ring fanout', ring.kind === 'audio' && ring.conversationId === direct.id)

  const joinedP = waitFor(sa, 'erk:call:joined', (p) => p.callId === callId && p.userId === b, 6000)
  sb.emit('erk:call:join', { callId })
  await joinedP; t('CALL join → joined broadcast', true)

  const sigP = waitFor(sb, 'erk:call:signal', (p) => p.callId === callId && p.data?.description?.type === 'offer', 6000)
  sa.emit('erk:call:signal', { callId, toUserId: b, data: { description: { type: 'offer', sdp: 'v=0 probe-offer' } } })
  const sig = await sigP; t('CALL signal offer A→B', sig.data.description.sdp.includes('probe-offer'))

  const sigP2 = waitFor(sa, 'erk:call:signal', (p) => p.callId === callId && p.data?.candidate, 6000)
  sb.emit('erk:call:signal', { callId, toUserId: a, data: { candidate: { candidate: 'candidate:1 probe', sdpMid: '0' } } })
  const sig2 = await sigP2; t('CALL signal candidate B→A', !!sig2.data.candidate)

  const stateP = waitFor(sa, 'erk:call:state', (p) => p.callId === callId && p.userId === b, 6000)
  sb.emit('erk:call:state', { callId, mic: true, cam: false, screen: false })
  const st = await stateP; t('CALL state broadcast', st.mic === true)

  const leaveP = waitFor(sa, 'erk:call:leave', (p) => p.callId === callId && p.userId === b, 6000).catch(() => null)
  sb.emit('erk:call:leave', { callId })
  const left = await leaveP; t('CALL leave broadcast', !!left)

  sa.emit('erk:call:hangup', { callId, reason: 'PROBE' })
  t('CALL hangup sent (no crash)', true)

  sa.disconnect(); sb.disconnect()
  await db.session.deleteMany({ where: { id: { in: [sA.id, sB.id] } } })
  const pass = results.filter((r) => r.ok).length
  console.log(`\n${pass}/${results.length} passed`)
  await db.$disconnect()
  process.exit(pass === results.length ? 0 : 1)
}
main().catch((e) => { console.error('FATAL', e.message); process.exit(1) }).finally(() => process.exit(0))
