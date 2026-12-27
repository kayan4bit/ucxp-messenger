// TURN-over-TCP allocation prober — verifies credentials via real Allocate handshake
import net from 'node:net'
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
function parseAttrs(msg) {
  const out = {}
  let off = 20
  while (off + 4 <= msg.length) {
    const at = msg.readUInt16BE(off)
    const al = msg.readUInt16BE(off + 2)
    out[at] = msg.subarray(off + 4, off + 4 + al)
    off += 4 + al + ((4 - (al % 4)) % 4)
  }
  return out
}

function probe(host, port, user, pass, timeoutMs = 6000) {
  return new Promise((resolve) => {
    const sock = net.createConnection({ host, port })
    sock.setTimeout(timeoutMs)
    let done = false
    const finish = (ok, detail) => {
      if (done) return
      done = true
      try { sock.destroy() } catch {}
      resolve({ ok, detail })
    }
    const timer = setTimeout(() => finish(false, 'timeout'), timeoutMs)
    sock.on('error', (e) => finish(false, e.code))
    let buf = Buffer.alloc(0)
    sock.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk])
      if (buf.length < 20) return
      const type = buf.readUInt16BE(0)
      const len = buf.readUInt16BE(2)
      if (buf.length < 20 + len) return
      const msg = buf.subarray(0, 20 + len)
      const attrs = parseAttrs(msg)
      if (type === 0x0111) {
        const realm = attrs[0x0014]?.toString() ?? ''
        const nonce = attrs[0x0015]?.toString() ?? ''
        if (!realm || !nonce) return finish(false, '401 missing realm/nonce')
        const key = crypto.createHash('md5').update(`${user}:${realm}:${pass}`).digest()
        const tid2 = crypto.randomBytes(12)
        const reqAttrs = [
          attr(0x0019, Buffer.from([0x11])),
          attr(0x0006, Buffer.from(user)),
          attr(0x0015, Buffer.from(nonce)),
          attr(0x0014, Buffer.from(realm)),
        ]
        const base = stunMsg(0x0003, reqAttrs, tid2)
        const mi = crypto.createHmac('sha1', key).update(base).digest()
        sock.write(Buffer.concat([base, attr(0x0008, mi)]))
        return
      }
      if (type === 0x0103) return finish(false, '403 forbidden (credentials rejected)')
      if (type === 0x0004) {
        clearTimeout(timer)
        return finish(true, 'ALLOCATION GRANTED')
      }
    })
    // TCP STUN framing: raw STUN message, no prefix
    sock.write(stunMsg(0x0003, [attr(0x0019, Buffer.from([0x11]))], crypto.randomBytes(12)))
  })
}

const host = process.argv[2] || 'turn.cloudflare.com'
const port = Number(process.argv[3] || 3478)
const user = process.argv[4] || 'turn'
const pass = process.argv[5] || 'turn'
const r = await probe(host, port, user, pass)
console.log(`${host}:${port} user=${user} →`, r.ok ? 'TURN WORKS — ' + r.detail : 'FAIL — ' + r.detail)
process.exit(0)
