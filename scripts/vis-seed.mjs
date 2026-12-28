// Registers a visual-check account pair, opens a chat, seeds one
// message — for browser screenshots of the UI changes.
import crypto from 'node:crypto'
import { writeFileSync } from 'node:fs'

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:7860'
const RUN = Math.random().toString(36).slice(2, 8)
const PASSWORD = 'AuditPass2026!'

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
  } catch {}
  return { status: res.status, json, text }
}
function keypair() {
  const { publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' })
  return publicKey.export({ format: 'jwk' })
}
async function register(tag) {
  const j = jar()
  const username = `${tag}${RUN}`
  const res = await call(j, 'POST', '/api/auth/register', {
    username,
    password: PASSWORD,
    displayName: tag === 'a' ? 'Walk By Tester' : 'Peer Person',
    deviceToken: `vis-${tag}-${RUN}`,
    publicIdentityKey: keypair(),
    signingPublicKey: keypair(),
    vaultBlob: 'vault-blob',
    vaultSalt: 'vault-salt',
  })
  if (res.status !== 200 && res.status !== 201) {
    throw new Error(`register ${tag} failed: ${res.status} ${res.text.slice(0, 200)}`)
  }
  return { j, username }
}

const a = await register('a')
const b = await register('b')
console.log('registered', a.username, b.username)
writeFileSync('/tmp/vis-creds.json', JSON.stringify({ a: a.username, b: b.username, password: PASSWORD }, null, 2))
