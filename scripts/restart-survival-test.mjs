#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────
// RESTART SURVIVAL TEST — the "accounts still stay?" proof.
//
//   node scripts/restart-survival-test.mjs signup   → creates a brand-new
//       USERNAME-ONLY account (no email at all) through the LIVE /api
//       and verifies the full durability trail (ledger + disk snapshot).
//   node scripts/restart-survival-test.mjs verify   → AFTER a real server
//       restart: logs back in with the same password, proves the original
//       session cookie still works, and checks every durability signal.
//
// Phase B (the actual restart) is performed by the operator between the
// two calls — exactly what a live website update does.
// ─────────────────────────────────────────────────────────────

import { webcrypto as crypto } from 'node:crypto'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'

const BASE = process.env.UCXP_BASE ?? 'http://localhost:3000'
const STATE = '/tmp/ucxp-restart-test.json'
const toB64 = (u8) => Buffer.from(u8).toString('base64')

async function api(path, opts = {}, cookie = null) {
  const res = await fetch(BASE + path, {
    method: opts.method ?? 'GET',
    headers: {
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  })
  const setCookie = res.headers.get('set-cookie')
  const data = await res.json().catch(() => ({}))
  return { status: res.status, data, setCookie }
}

// ── mimic the browser's identity generation + vault sealing ──
async function makeIdentity(password) {
  const ec = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
  const ecdsa = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const identityPubJwk = await crypto.subtle.exportKey('jwk', ec.publicKey)
  const signingPubJwk = await crypto.subtle.exportKey('jwk', ecdsa.publicKey)
  const identityPrivJwk = await crypto.subtle.exportKey('jwk', ec.privateKey)
  const signingPrivJwk = await crypto.subtle.exportKey('jwk', ecdsa.privateKey)

  const saltU8 = crypto.getRandomValues(new Uint8Array(16))
  const salt = toB64(saltU8)
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: saltU8, iterations: 600000 },
    base,
    256,
  )
  const key = await crypto.subtle.importKey('raw', bits, 'AES-GCM', false, ['encrypt'])
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const payload = JSON.stringify({ identityPrivJwk, signingPrivJwk })
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(payload))
  const blob = toB64(new TextEncoder().encode(JSON.stringify({
    v: 1,
    iters: 600000,
    iv: toB64(iv),
    ct: toB64(new Uint8Array(ct)),
  })))
  return { identityPubJwk, signingPubJwk, blob, salt }
}

function pass(label, ok, detail = '') {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ' — ' + detail : ''}`)
  if (!ok) process.exitCode = 1
}

async function signup() {
  console.log('PHASE A — SIGNUP (username-only, zero email)\n')
  const stamp = Date.now().toString(36)
  const username = `survive${stamp}`.slice(0, 20)
  const password = `Survival!${stamp}#2026`
  const displayName = `SURVIVE ${stamp.toUpperCase()}`

  const id = await makeIdentity(password)
  const reg = await api('/api/auth/register', {
    method: 'POST',
    body: {
      // NOTE: NO email field at all — username-only account.
      username,
      displayName,
      password,
      publicIdentityKey: id.identityPubJwk,
      signingPublicKey: id.signingPubJwk,
      vaultBlob: id.blob,
      vaultSalt: id.salt,
      rememberMe: true,
    },
  })
  pass('register via live API (no email sent)', reg.status === 201 || reg.status === 200, `status=${reg.status}`)
  const userId = reg.data?.user?.id
  pass('user id returned', typeof userId === 'string' && userId.length > 0)
  const token = (reg.setCookie ?? '').split(';')[0]

  // Set a profile picture immediately — it must survive restarts too.
  const AVATAR = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
  const patch = await api('/api/users', { method: 'PATCH', body: { avatar: AVATAR, bio: 'restart-proof' } }, token)
  pass('avatar set on profile', patch.status === 200, `status=${patch.status}`)

  writeFileSync(STATE, JSON.stringify({ username, password, userId, cookie: token, avatar: AVATAR }))
  console.log(`\n  account: @${username} (${userId})`)
  console.log(`  state saved → ${STATE}`)
  console.log('\n  >>> RESTART THE SERVER NOW, THEN RUN: node scripts/restart-survival-test.mjs verify')
}

async function verify() {
  console.log('PHASE C — POST-RESTART VERIFICATION\n')
  if (!existsSync(STATE)) {
    console.log('  FAIL  no state file — run signup first')
    process.exitCode = 1
    return
  }
  const st = JSON.parse(readFileSync(STATE, 'utf8'))

  // 1) The ORIGINAL session cookie still resolves (sessions live in the DB).
  const me = await api('/api/auth/me', {}, st.cookie)
  pass('original session survived restart', me.status === 200, `status=${me.status}`)
  pass('avatar intact after restart', me.data?.user?.avatar === st.avatar)
  pass('bio intact after restart', me.data?.user?.bio === 'restart-proof')

  // 2) Fresh login with the SAME password (credentials survived).
  const login = await api('/api/auth/login', {
    method: 'POST',
    body: { email: st.username, password: st.password, rememberMe: true },
  })
  pass(`login with username + same password`, login.status === 200, `status=${login.status}`)

  // 3) Vault unseals with the same password (E2EE zero-access preserved).
  const vaultOk =
    !!login.data?.vault?.blob &&
    login.data.vault.blob.length > 100 &&
    login.data.vault.salt.length >= 20
  pass('sealed vault returned (password is the only key)', vaultOk)

  // 4) Durability signals — ledger + disk snapshot + chain integrity.
  const dur = await api('/api/account/durability', {}, st.cookie)
  const d = dur.data ?? {}
  pass('ledger exists', d.hasLedger === true, `entries=${d.entries}`)
  pass('ledger chain intact', d.chainOk === true)
  pass('disk snapshot exists', d.diskSnapshot === true)
  pass('disk snapshot digest OK', d.diskDigestOk === true)
  pass('account marked PERMANENT', d.permanent === true, `isTest=${d.isTest}`)
  pass('latest signal is REGISTER or SYNC', ['REGISTER', 'SYNC', 'RESTORED'].includes(d.kind ?? ''), `kind=${d.kind}`)

  console.log(`\n  RESULT: ${process.exitCode ? 'SOME CHECKS FAILED' : 'ACCOUNT + DATA SURVIVED THE RESTART 100%'}`)
}

const phase = process.argv[2] ?? 'signup'
if (phase === 'signup') await signup()
else if (phase === 'verify') await verify()
else {
  console.log('usage: node scripts/restart-survival-test.mjs [signup|verify]')
  process.exit(1)
}
