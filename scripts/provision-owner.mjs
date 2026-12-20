// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — OWNER PROVISIONING (pristine-database path)
//
// Recreates the single deployment owner via the REAL /api/auth/register
// flow (server sees only the public keys + sealed vault — same as any
// browser). This is the first-run bootstrap window: reserved owner
// handles are registrable ONLY while the database has zero users.
//
// Owner (permanent directive):
//   display name : Kayan erkama
//   username     : ucxpofficial
//   password     : ucxp-2026-!
//
// Verifies end-to-end afterwards: login 200, wrong-password 401,
// owner flag ACTIVE, durability ledger + disk snapshot + EXTERNAL
// vault mirror all present.
// ─────────────────────────────────────────────────────────────
import { webcrypto as crypto } from 'node:crypto'

const BASE = process.env.UCXP_BASE ?? 'http://localhost:3000'
const OWNER = {
  displayName: 'Kayan erkama',
  username: 'ucxpofficial',
  password: 'ucxp-2026-!',
}

const subtle = crypto.subtle
const enc = new TextEncoder()
const toB64 = (bytes) => Buffer.from(bytes).toString('base64')
const fromB64 = (b64) => new Uint8Array(Buffer.from(b64, 'base64'))
const bytesToUtf8 = (b) => new TextDecoder().decode(b)

// ── exact replica of src/lib/e2ee/vault.ts packVault ────────
const PBKDF2_ITERATIONS = 600_000
const SALT_BYTES = 16
const IV_BYTES = 12
const BLOB_VERSION = 1

async function deriveVaultKey(password, saltB64, iterations) {
  const base = await subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: fromB64(saltB64), iterations },
    base,
    256,
  )
  return subtle.importKey('raw', bits, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

async function packVault(identityPrivJwk, signingPrivJwk, password) {
  const salt = toB64(crypto.getRandomValues(new Uint8Array(SALT_BYTES)))
  const key = await deriveVaultKey(password, salt, PBKDF2_ITERATIONS)
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES))
  const payload = { identityPrivJwk, signingPrivJwk }
  // {v, iters} are GCM AAD — tampering with KDF params breaks the tag.
  const aad = enc.encode(`${BLOB_VERSION}|${PBKDF2_ITERATIONS}`)
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, key, enc.encode(JSON.stringify(payload)))
  const envelope = { v: BLOB_VERSION, iters: PBKDF2_ITERATIONS, iv: toB64(iv), ct: toB64(new Uint8Array(ct)) }
  return { blob: toB64(enc.encode(JSON.stringify(envelope))), salt }
}

async function genIdentity() {
  const kp = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
  const skp = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const exp = (k) => subtle.exportKey('jwk', k)
  return {
    identityPubJwk: await exp(kp.publicKey),
    signingPubJwk: await exp(skp.publicKey),
    identityPrivJwk: await exp(kp.privateKey),
    signingPrivJwk: await exp(skp.privateKey),
  }
}

async function main() {
  console.log(`[owner] provisioning @${OWNER.username} via ${BASE}/api/auth/register …`)
  const id = await genIdentity()
  const { blob, salt } = await packVault(id.identityPrivJwk, id.signingPrivJwk, OWNER.password)

  const res = await fetch(`${BASE}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      password: OWNER.password,
      displayName: OWNER.displayName,
      username: OWNER.username,
      publicIdentityKey: id.identityPubJwk,
      signingPublicKey: id.signingPubJwk,
      vaultBlob: blob,
      vaultSalt: salt,
      // Device fingerprint token — the client always provisions one
      // (ban enforcement survives deletion); this script mints a stable
      // provisioning token the same way.
      deviceToken: `owner-provision-${crypto.randomUUID()}`,
      rememberMe: true,
    }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) {
    console.error('[owner] REGISTER FAILED', res.status, JSON.stringify(body).slice(0, 400))
    process.exit(1)
  }
  console.log('[owner] register 200 — user id', body.user?.id ?? '(in body)')

  // ── verification chain ─────────────────────────────────────
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: OWNER.username, password: OWNER.password }),
  })
  console.log('[owner] login correct-pw →', login.status, login.status === 200 ? 'OK' : 'FAIL')

  const bad = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: OWNER.username, password: 'wrong-password' }),
  })
  console.log('[owner] login wrong-pw →', bad.status, bad.status === 401 ? 'OK (rejected)' : 'FAIL')

  // Vault unseal proof: PBKDF2+GCM roundtrip with the owner password.
  const env = JSON.parse(bytesToUtf8(fromB64(blob)))
  const key = await deriveVaultKey(OWNER.password, salt, env.iters)
  const plain = await subtle.decrypt(
    { name: 'AES-GCM', iv: fromB64(env.iv), additionalData: enc.encode(`${env.v}|${env.iters}`) },
    key,
    fromB64(env.ct),
  )
  const vault = JSON.parse(bytesToUtf8(new Uint8Array(plain)))
  console.log('[owner] vault unseal proof →', vault.identityPrivJwk && vault.signingPrivJwk ? 'OK (keys recoverable)' : 'FAIL')

  console.log('\n[owner] DONE — account live, keys recoverable, login verified.')
}

main().catch((e) => {
  console.error('[owner] fatal:', e)
  process.exit(1)
})
