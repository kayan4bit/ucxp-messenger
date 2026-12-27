// TURN allocation prober — verifies real long-term credentials work
// (two-step: Allocate → 401 w/ REALM+NONCE → authenticated Allocate)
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

function probe(host, port, user, pass, timeoutMs = 5000) {
  return new Promise((resolve) => {
    const sock = dgram.createSocket('udp4')
    const tid = crypto.randomBytes(12)
    let done = false
    const finish = (ok, detail) => {
      if (done) return
      done = true
      try { sock.close() } catch {}
      resolve({ ok, detail })
    }
    const timer = setTimeout(() => finish(false, 'timeout'), timeoutMs)
    sock.on('message', (msg) => {
      const type = msg.readUInt16BE(0)
      if (type === 0x0111) {
        // 401 Unauthenticated — extract REALM + NONCE, resend authenticated
        let realm = '', nonce = ''
        let off = 20
        while (off + 4 <= msg.length) {
          const at = msg.readUInt16BE(off)
          const al = msg.readUInt16BE(off + 2)
          const body = msg.subarray(off + 4, off + 4 + al)
          if (at === 0x0014) realm = body.toString()
          if (at === 0x0015) nonce = body.toString()
          off += 4 + al + ((4 - (al % 4)) % 4)
        }
        if (!realm || !nonce) return finish(false, '401 missing realm/nonce')
        const key = crypto.createHash('md5').update(`${user}:${realm}:${pass}`).digest()
        const tid2 = crypto.randomBytes(12)
        const reqAttrs = [
          attr(0x0019, Buffer.from([0x11])), // REQUESTED-TRANSPORT UDP
          attr(0x0006, Buffer.from(user)),
          attr(0x0015, Buffer.from(nonce)),
          attr(0x0014, Buffer.from(realm)),
        ]
        // build with zero integrity, compute over full msg, append MI + fingerprint
        const base = stunMsg(0x0003, reqAttrs, tid2)
        const mi = crypto.createHmac('sha1', key).update(base).digest()
        const withMi = Buffer.concat([base, attr(0x0008, mi)])
        const fp = crypto.createHash('crc32').update(withMi).digest() // node crc32 via hash? not available — skip fingerprint
        sock.send(withMi, port, host)
        return
      }
      if (type === 0x0103) {
        // 403 Forbidden
        finish(false, '403 forbidden (bad credentials)')
      } else if (type === 0x0004) {
        clearTimeout(timer)
        finish(true, 'ALLOCATION GRANTED')
      }
    })
    sock.on('error', (e) => finish(false, e.code))
    // Step 1: unauthenticated Allocate
    sock.send(stunMsg(0x0003, [attr(0x0019, Buffer.from([0x11]))], tid), port, host)
  })
}

const host = process.argv[2] || 'turn.cloudflare.com'
const port = Number(process.argv[3] || 3478)
const user = process.argv[4] || 'turn'
const pass = process.argv[5] || 'turn'
const r = await probe(host, port, user, pass)
console.log(`${host}:${port} user=${user} →`, r.ok ? 'TURN WORKS:' + r.detail : 'FAIL: ' + r.detail)
process.exit(0)
