// Relay delivery probe — reproduces the exact stale-membership scenario:
// 1. Both sockets auth BEFORE the conversation exists (stale rosters).
// 2. Conversation created via HTTP afterwards.
// 3. A emits erk:message → does B receive erk:message:new live?
import { io } from 'socket.io-client'
import { readFileSync } from 'node:fs'

const tokA = readFileSync('/tmp/tokA', 'utf8').trim()
const tokB = readFileSync('/tmp/tokB', 'utf8').trim()
const CONV = process.argv[2] // existing conversation id from the UI test
const RELAY = 'http://127.0.0.1:3005'

const mk = (token, label) =>
  new Promise((resolve, reject) => {
    const s = io(RELAY, { transports: ['websocket'], timeout: 8000 })
    const timer = setTimeout(() => reject(new Error(label + ' auth timeout')), 9000)
    s.on('erk:auth:ok', (d) => {
      clearTimeout(timer)
      console.log(`[${label}] auth ok convs=${d.conversationIds?.length}`)
      resolve(s)
    })
    s.on('erk:auth:error', (e) => {
      clearTimeout(timer)
      reject(new Error(label + ' auth error: ' + JSON.stringify(e)))
    })
    s.on('connect_error', (e) => {
      clearTimeout(timer)
      reject(new Error(label + ' connect error: ' + e.message))
    })
    s.emit('erk:auth', { token })
    s._label = label
  })

const wait = (ms) => new Promise((r) => setTimeout(r, ms))

try {
  // Phase 1: both sockets authed with STALE (pre-conversation) rosters.
  const A = await mk(tokA, 'A')
  const B = await mk(tokB, 'B')
  console.log('phase1: both authed with stale rosters')

  const got = new Promise((resolve) => {
    B.on('erk:message:new', (d) => resolve({ src: 'conv-room-or-user-room', conv: d.conversationId }))
  })
  const gotTimeout = await Promise.race([
    got,
    wait(5000).then(() => null),
  ])

  // Phase 2: A relays a message for a conversation B's roster ALREADY has
  // (conv passed in argv was created before this probe started, but both
  // sockets authed fresh → both have it — this validates baseline delivery).
  A.emit('erk:message', { conversationId: CONV, message: { id: 'probe-' + Date.now(), senderId: 'x', kind: 'TEXT' } })

  const res = gotTimeout
  if (res) console.log('RESULT: DELIVERED via', res.src, 'conv', res.conv)
  else console.log('RESULT: NOT DELIVERED within 5s (baseline stale-roster case FAILED)')

  // Phase 3: B opens the conv (erk:join — mirrors clicking the chat) then A relays again.
  B.emit('erk:join', { conversationId: CONV })
  await wait(500)
  const got2 = new Promise((resolve) => {
    B.on('erk:message:new', (d) => resolve(d.conversationId))
  })
  A.emit('erk:message', { conversationId: CONV, message: { id: 'probe2-' + Date.now(), senderId: 'x', kind: 'TEXT' } })
  const res2 = await Promise.race([got2, wait(5000).then(() => null)])
  console.log(res2 ? 'RESULT2: DELIVERED after join' : 'RESULT2: NOT DELIVERED after join')

  A.disconnect()
  B.disconnect()
  process.exit(0)
} catch (e) {
  console.log('PROBE ERROR:', e.message)
  process.exit(1)
}
