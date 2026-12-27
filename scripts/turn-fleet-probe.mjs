// Batch TURN fleet probe — find any ALIVE public TURN endpoint.
// Step 1: STUN binding sanity check (is UDP egress working at all?)
// Step 2: TURN Allocate handshake with documented public creds.
import dgram from 'node:dgram'
import crypto from 'node:crypto'

function attr(type, buf) {
  const pad = (4 - (buf.length % 4)) % 4
  const head = Buffer.alloc(4)
  head.writeUInt16BE(type)
  head.writeUInt16BE(buf.length)
  return Buffer.concat([head, buf, Buffer.alloc(pad)])
}
function stunMsg(type, attrs, tid) {
  const len = attrs.reduce((n, a) => n + a.length, 0)
  const head = Buffer.alloc(20)
  head.writeUInt16BE(type)
  head.writeUInt16BE(len)
  head.writeUInt32BE(0x2112a442)
  tid.copy(head, 8)
  return Buffer.concat([head, ...attrs])
}

function udpProbe(host, port, steps, timeoutMs = 6000) {
  // steps: function(replyHandler, send) — custom handshake
  return new Promise((resolve) => {
    const sock = dgram.createSocket('udp4')
    let done = false
    const finish = (ok, detail) => {
      if (done) return
      done = true
      clearTimeout(timer)
      try { sock.close() } catch {}
      resolve({ ok, detail })
    }
    const timer = setTimeout(() => finish(false, 'timeout'), timeoutMs)
    sock.on('message', (msg, rinfo) => steps(msg, rinfo, finish, (buf) => sock.send(buf, port, host)))
    sock.on('error', (e) => finish(false, e.code))
    steps(null, null, finish, (buf) => sock.send(buf, port, host))
  })
}

function stunBinding(host, port) {
  return udpProbe(host, port, (msg, rinfo, finish, send) => {
    if (msg === null) {
      send(stunMsg(0x0001, [], crypto.randomBytes(12)))
      return
    }
    const type = msg.readUInt16BE(0)
    if (type === 0x0101) finish(true, 'STUN binding OK')
    else if (type === 0x0111) finish(true, `STUN error ${msg.readUInt16BE(2)}`)
    else finish(false, `unexpected type ${type}`)
  })
}

function turnAlloc(host, port, user, pass) {
  const tid = crypto.randomBytes(12)
  const creds = { realm: '', nonce: '' }
  return udpProbe(host, port, (msg, rinfo, finish, send) => {
    if (msg === null) {
      send(stunMsg(0x0003, [attr(0x0019, Buffer.from([0x11]))], tid))
      return
    }
    const type = msg.readUInt16BE(0)
    if (type === 0x0111) {
      let off = 20
      while (off + 4 <= msg.length) {
        const at = msg.readUInt16BE(off)
        const al = msg.readUInt16BE(off + 2)
        const body = msg.subarray(off + 4, off + 4 + al)
        if (at === 0x0014) creds.realm = body.toString()
        if (at === 0x0015) creds.nonce = body.toString()
        off += 4 + al + ((4 - (al % 4)) % 4)
      }
      if (!creds.realm || !creds.nonce) return finish(false, '401 w/o realm/nonce')
      const key = crypto.createHash('md5').update(`${user}:${creds.realm}:${pass}`).digest()
      const tid2 = crypto.randomBytes(12)
      const reqAttrs = [
        attr(0x0019, Buffer.from([0x11])),
        attr(0x0006, Buffer.from(user)),
        attr(0x0015, Buffer.from(creds.nonce)),
        attr(0x0014, Buffer.from(creds.realm)),
      ]
      const base = stunMsg(0x0003, reqAttrs, tid2)
      const mi = crypto.createHmac('sha1', key).update(base).digest()
      send(Buffer.concat([base, attr(0x0008, mi)]))
      return
    }
    if (type === 0x0103) finish(false, '403 forbidden — alive but creds rejected')
    else if (type === 0x0004) finish(true, 'ALLOCATION GRANTED — TURN FULLY WORKS')
    else if (type === 0x0009) finish(false, 'server responded with BINDING (not TURN)')
    else finish(false, `unexpected type 0x${type.toString(16)}`)
  })
}

const CANDIDATES = [
  // [host, port, user, pass, label]
  ['stun.l.google.com', 19302, '', '', 'STUN-sanity'],
  ['stun.cloudflare.com', 3478, '', '', 'STUN-sanity'],
  ['turn.metered.ca', 80, 'openrelayproject', 'openrelayproject', 'metered/openrelay'],
  ['turn.metered.ca', 443, 'openrelayproject', 'openrelayproject', 'metered/openrelay-443'],
  ['turn.metered.ca', 443, 'openrelayproject', 'openrelayproject', 'metered/openrelay-443b'],
  ['relay1.expressturn.com', 3478, 'free', 'freebit', 'expressturn-free'],
  ['turn.anyfirewall.com', 443, 'webrtc', 'webrtc', 'anyfirewall-webrtc'],
  ['turn.anyfirewall.com', 3478, 'webrtc', 'webrtc', 'anyfirewall-webrtc-udp'],
  ['turn.meetecho.com', 3478, 'meetecho', 'meetecho', 'meetecho'],
  ['turn.cloudflare.com', 3478, 'turn', 'turn', 'cloudflare-anon'],
  ['numb.viagenie.ca', 3478, 'webrtc', 'webrtc', 'viagenie-legacy'],
  ['openrelay.metered.ca', 80, 'openrelayproject', 'openrelayproject', 'openrelay-legacy'],
  ['turn.freeswitch.org', 3478, 'freeswitch', 'freeswitch', 'freeswitch'],
  ['turn.js.djph.dev', 443, 'turn', 'turn', 'djph'],
]

console.log('── TURN FLEET PROBE ──')
const results = await Promise.all(
  CANDIDATES.map(async ([h, p, u, pw, label]) => {
    if (u === '') {
      const r = await stunBinding(h, p)
      return { label, h, p, ...r }
    }
    const r = await turnAlloc(h, p, u, pw)
    return { label, h, p, ...r }
  }),
)
for (const r of results) {
  const tag = r.ok ? 'OK    ' : 'dead  '
  console.log(`${tag} ${r.label.padEnd(22)} ${r.h}:${r.p} → ${r.detail}`)
}
console.log('── DONE ──')
process.exit(0)
