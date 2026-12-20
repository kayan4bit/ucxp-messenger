const BASE = 'http://127.0.0.1:3000'
const { subtle } = globalThis.crypto
function b64(buf) { return Buffer.from(buf).toString('base64') }
function hex(buf) { return Buffer.from(buf).toString('hex') }
async function api(path, { method = 'GET', body, token } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: res.status, json: await res.json().catch(() => ({})) }
}
async function makeIdentity() {
  const id = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey'])
  const sig = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  return { idPub: await subtle.exportKey('jwk', id.publicKey), idPriv: await subtle.exportKey('jwk', id.privateKey), sigPub: await subtle.exportKey('jwk', sig.publicKey), sigPriv: await subtle.exportKey('jwk', sig.privateKey) }
}
async function packVault(identity, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const kdf = await subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey'])
  const key = await subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' }, kdf, { name: 'AES-GCM', length: 256 }, false, ['encrypt'])
  const pt = new TextEncoder().encode(JSON.stringify({ identityPrivJwk: identity.idPriv, signingPrivJwk: identity.sigPriv }))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  return { blob: b64(new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, key, pt))), salt: hex(salt) }
}
const uniq = Date.now().toString(36).slice(-6)
async function reg(name) {
  const identity = await makeIdentity()
  const vault = await packVault(identity, 'RA-TEST-2026!')
  const r = await api('/api/auth/register', { method: 'POST', body: { username: name, password: 'RA-TEST-2026!', displayName: name.toUpperCase(), publicIdentityKey: identity.idPub, signingPublicKey: identity.sigPub, vaultBlob: vault.blob, vaultSalt: vault.salt, rememberMe: true } })
  return { status: r.status, json: r.json }
}
const ra = await reg(`rp${uniq}`)
console.log('A →', ra.status, ra.json.sessionToken ? 'ok' : JSON.stringify(ra.json).slice(0, 100))
const rb = await reg(`rq${uniq}`)
console.log('B →', rb.status, rb.json.sessionToken ? 'ok' : JSON.stringify(rb.json).slice(0, 100))
const g = await api('/api/conversations', { method: 'POST', token: ra.json.sessionToken, body: { type: 'GROUP', userIds: [rb.json.user.id], name: 'REPRO GROUP' } })
console.log('group →', g.status, g.json.conversation?.id ?? JSON.stringify(g.json).slice(0, 100))
if (g.json.conversation?.id) {
  const patch = await api(`/api/conversations/${g.json.conversation.id}`, { method: 'PATCH', token: ra.json.sessionToken, body: { name: 'REPRO GROUP v2' } })
  console.log('PATCH →', patch.status, JSON.stringify(patch.json).slice(0, 100))
  console.log('ALIVE AFTER PATCH — server:', (await api('/api/stats')).status)
}
