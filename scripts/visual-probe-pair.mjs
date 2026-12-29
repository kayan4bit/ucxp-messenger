// Post-deploy visual-verification probes (REAL vault envelopes this time):
// register two accounts exactly like the e2e suite does (proper PBKDF2
// vault blob), open a DIRECT conversation, send messages, print the
// credentials for the browser check. CLEANUP afterwards:
//   node scripts/purge-test-accounts-pg.mjs <url> --apply
import { webcrypto as crypto } from 'node:crypto'

const BASE = process.env.E2E_BASE || 'https://ucxpmessenger-67kj.zai-ai.site'
const STAMP = Math.random().toString(36).slice(2, 8)
const DEVICE = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex')
const A = { username: `visA${STAMP}`.slice(0, 18), password: `VisA-${STAMP}-pass!`, displayName: 'VIS A' }
const B = { username: `visB${STAMP}`.slice(0, 18), password: `VisB-${STAMP}-pass!`, displayName: 'VIS B' }
const subtle = crypto.subtle

function b64(buf) { return Buffer.from(buf).toString('base64') }
function hex(buf) { return Buffer.from(buf).toString('hex') }

async function makeIdentity() {
  const id = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey'])
  const sig = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  return {
    idPub: await subtle.exportKey('jwk', id.publicKey),
    idPriv: await subtle.exportKey('jwk', id.privateKey),
    sigPub: await subtle.exportKey('jwk', sig.publicKey),
    sigPriv: await subtle.exportKey('jwk', sig.privateKey),
  }
}

async function packVault(identity, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const kdf = await subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey'])
  const key = await subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' }, kdf, { name: 'AES-GCM', length: 256 }, false, ['encrypt'])
  const plaintext = new TextEncoder().encode(JSON.stringify({ identityPrivJwk: identity.idPriv, signingPrivJwk: identity.sigPriv }))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext)
  return { blob: b64(new Uint8Array(ct)), salt: hex(salt) }
}

async function api(path, { method = 'GET', body, token } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const json = await res.json().catch(() => ({}))
  return { status: res.status, json }
}

async function register(u, device) {
  const identity = await makeIdentity()
  const vault = await packVault(identity, u.password)
  const r = await api('/api/auth/register', {
    method: 'POST',
    body: {
      username: u.username, password: u.password, displayName: u.displayName,
      publicIdentityKey: identity.idPub, signingPublicKey: identity.sigPub,
      vaultBlob: vault.blob, vaultSalt: vault.salt,
      rememberMe: true, deviceToken: device,
    },
  })
  if (r.status !== 200) throw new Error(`register ${u.username}: ${r.status} ${JSON.stringify(r.json).slice(0, 200)}`)
  return r.json
}

const regA = await register(A, DEVICE)
const regB = await register(B, DEVICE + 'b')

const conv = await api('/api/conversations', {
  method: 'POST', token: regA.sessionToken,
  body: { type: 'DIRECT', userIds: [regB.user.id] },
})
if (conv.status !== 200) throw new Error('conversation: ' + conv.status + JSON.stringify(conv.json).slice(0, 200))
const convId = conv.json.conversation ? conv.json.conversation.id : conv.json.id

for (const [i, text] of ['hello from the visual probe', 'second bubble', 'third bubble test message that is a bit longer to check wrapping'].entries()) {
  const m = await api(`/api/conversations/${convId}/messages`, {
    method: 'POST', token: regA.sessionToken,
    body: { ciphertext: b64(Buffer.from(text)), iv: b64(Buffer.alloc(12, i)), signature: 'e2e-visual-probe', kind: 'TEXT' },
  })
  if (m.status !== 200) throw new Error('send ' + i + ': ' + m.status + JSON.stringify(m.json).slice(0, 200))
}

const hist = await api(`/api/conversations/${convId}/messages`, { token: regA.sessionToken })
console.log('served messages:', (hist.json.messages ?? []).length)
console.log(JSON.stringify({ username: A.username, password: A.password, convId, otherUser: B.username }))
