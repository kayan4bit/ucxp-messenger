// Gateway relay probe — simulates the browser socket path exactly:
// two clients connect via :81 gateway (?XTransformPort=3005), auth, join
// the same conversation, A sends an encrypted-looking payload, B must
// receive it live. EXPECTED: RESULT: DELIVERED
import io from 'socket.io-client'

const URL = process.env.PROBE_URL || 'http://localhost:81'
const CONV_ID = process.argv[2] || 'cmwrpi67z000epco0jz2yazkl'
const TOKEN_A = process.env.TOKEN_A || (await import('fs')).readFileSync('/tmp/tokA', 'utf8').trim()
const TOKEN_B = process.env.TOKEN_B || (await import('fs')).readFileSync('/tmp/tokB', 'utf8').trim()

const wait = (ms) => new Promise((r) => setTimeout(r, ms))

function mkClient(token, label) {
  const s = io(`${URL}/?XTransformPort=3005`, {
    transports: ['websocket', 'polling'],
    reconnection: false,
    timeout: 10000,
  })
  let authed = false
  s.on('erk:auth:ok', (res) => {
    authed = true
    console.log(`[${label}] AUTH OK (event) convs=${JSON.stringify(res?.conversationIds ?? [])}`)
    s.emit('erk:join', { conversationId: CONV_ID }, (r) => console.log(`[${label}] JOIN ACK ${JSON.stringify(r).slice(0,120)}`))
  })
  s.on('erk:auth:error', (e) => console.log(`[${label}] AUTH ERROR: ${JSON.stringify(e)}`))
  s.on('connect', () => {
    console.log(`[${label}] connected ${s.id}`)
    s.emit('erk:auth', { token }, (res) => {
      if (res && res.ok) {
        authed = true
        console.log(`[${label}] AUTH OK (ack)`)
        s.emit('erk:join', { conversationId: CONV_ID })
      } else {
        console.log(`[${label}] AUTH ACK FAIL: ${JSON.stringify(res)}`)
      }
    })
  })
  s.on('connect_error', (e) => console.log(`[${label}] CONNECT_ERROR ${e.message}`))
  s.on('disconnect', (r) => console.log(`[${label}] disconnected ${r}`))
  return { s, getAuthed: () => authed }
}

const A = mkClient(TOKEN_A, 'A')
const B = mkClient(TOKEN_B, 'B')

let delivered = false
B.s.onAny((ev, ...args) => {
  if (ev !== 'erk:auth:ok') console.log(`[B] ANY EVENT ${ev}: ${JSON.stringify(args).slice(0, 220)}`)
  if (ev === 'erk:message:new') delivered = true
})

await wait(4000)
console.log(`A authed=${A.getAuthed()} B authed=${B.getAuthed()}`)
if (A.getAuthed()) {
  A.s.emit(
    'erk:message',
    {
      conversationId: CONV_ID,
      message: {
        id: 'probe-' + Date.now(),
        conversationId: CONV_ID,
        senderId: 'probe-a',
        kind: 'TEXT',
        ciphertext: 'probe-gateway-verification-payload',
        iv: 'probe-iv',
        createdAt: new Date().toISOString(),
      },
    },
    (res) => console.log(`[A] SEND ACK: ${JSON.stringify(res).slice(0, 200)}`)
  )
}
await wait(4000)
console.log(`RESULT: ${delivered ? 'DELIVERED' : 'NOT DELIVERED'}`)
A.s.disconnect()
B.s.disconnect()
process.exit(0)
