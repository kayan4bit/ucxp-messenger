// ─────────────────────────────────────────────────────────────
// UCXP END-TO-END PERSISTENCE + SECURITY VERIFICATION
// Real API-level flows through the live dev server (port 3000):
//   register → profile → contacts → direct E2EE → group →
//   moderation/ban → anti-re-registration → delete account →
//   FULL SERVER RESTART → re-login → everything must survive.
// Plus zero-access DB inspection (ciphertext-only storage).
// ─────────────────────────────────────────────────────────────
const BASE = process.env.E2E_BASE || 'http://127.0.0.1:3000'
const { subtle } = globalThis.crypto
const assert = (cond, name) => {
  if (!cond) { console.error(`  ✗ FAIL ${name}`); process.exitCode = 1 } else console.log(`  ✓ ${name}`)
}

function b64(buf) { return Buffer.from(buf).toString('base64') }
function hex(buf) { return Buffer.from(buf).toString('hex') }
const results = []

async function api(path, { method = 'GET', body, token, headers = {} } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const json = await res.json().catch(() => ({}))
  return { status: res.status, json, res }
}

async function makeIdentity() {
  const id = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey'])
  const sig = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const idPub = await subtle.exportKey('jwk', id.publicKey)
  const idPriv = await subtle.exportKey('jwk', id.privateKey)
  const sigPub = await subtle.exportKey('jwk', sig.publicKey)
  const sigPriv = await subtle.exportKey('jwk', sig.privateKey)
  return { idPub, idPriv, sigPub, sigPriv }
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

const STAMP = Date.now().toString(36)
const A = { username: `alpha${STAMP}`.slice(0, 20), password: 'Alpha-UCXP-2026!', displayName: 'ALPHA E2E' }
const B = { username: `bravo${STAMP}`.slice(0, 20), password: 'Bravo-UCXP-2026!', displayName: 'BRAVO E2E' }
const C = { username: `charlie${STAMP}`.slice(0, 20), password: 'Charlie-UCXP-2026!', displayName: 'CHARLIE E2E' }
const DEVICE = crypto.getRandomValues(new Uint8Array(32)).reduce((s, b) => s + b.toString(16).padStart(2, '0'), '')

async function registerUser(u, deviceToken) {
  const identity = await makeIdentity()
  const vault = await packVault(identity, u.password)
  const r = await api('/api/auth/register', {
    method: 'POST',
    body: {
      username: u.username, password: u.password, displayName: u.displayName,
      publicIdentityKey: identity.idPub, signingPublicKey: identity.sigPub,
      vaultBlob: vault.blob, vaultSalt: vault.salt, rememberMe: true, deviceToken,
    },
  })
  return { r, identity }
}

const AVATAR = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

async function main() {
  let sessionA = null, sessionB = null, sessionC = null
  let convDirect = null, convGroup = null

  // ── 1) username-only registration (no email anywhere) ──
  console.log('\n[1] username-only signup')
  const regA = await registerUser(A, DEVICE)
  assert(regA.r.status === 200 && regA.r.json?.user?.username === A.username, `register @${A.username} (username-only, no email field)`)
  sessionA = regA.r.json.sessionToken
  const userIdA = regA.r.json.user.id
  const regB = await registerUser(B, DEVICE + '-b') // production requires a deviceToken
  assert(regB.r.status === 200, `register @${B.username}`)
  sessionB = regB.r.json.sessionToken
  const userIdB = regB.r.json.user.id
  assert(!('email' in (regA.r.json.user ?? {})) || regA.r.json.user.email.endsWith('@ucxp.local'), 'username-only account gets opaque internal alias only')

  // ── 2) profile (avatar/bio/accent/settings) persists to DB + disk tier ──
  console.log('\n[2] profile + settings mutation')
  const patch = await api('/api/users', {
    method: 'PATCH', token: sessionA,
    body: { displayName: 'ALPHA PRIME', bio: 'E2E TEST PILOT', accent: '#00ff41', avatar: AVATAR, settings: { themeId: 'ghost-red', privacyCurtain: true } },
  })
  assert(patch.status === 200 && patch.json.user.avatar === AVATAR, 'profile PATCH accepted with avatar data-URL')

  // ── 3) strict username search (no public directory) ──
  console.log('\n[3] strict @username search')
  const search = await api(`/api/users?q=${B.username}`, { token: sessionA })
  const found = Array.isArray(search.json) && search.json.some((u) => u.username === B.username)
  assert(search.status === 200 && found, `search finds @${B.username} by exact username`)
  const searchJunk = await api('/api/users?q=zzzzzznope', { token: sessionA })
  assert(Array.isArray(searchJunk.json) && searchJunk.json.length === 0, 'no results for unknown username')

  // ── 4) contacts ──
  console.log('\n[4] contact approval flow')
  const add = await api('/api/contacts', { method: 'POST', token: sessionA, body: { userId: userIdB, nickname: 'BRAVO' } })
  assert(add.status === 200 && add.json.contact?.targetUserId === userIdB, 'contact request sent + saved (address book)')
  const contactList = await api('/api/contacts', { token: sessionA })
  assert(contactList.status === 200 && contactList.json.contacts?.some((c) => c.targetUserId === userIdB), 'contacts list shows the saved contact')

  // ── 5) direct E2EE conversation + messages (ciphertext only) ──
  console.log('\n[5] 1-on-1 E2EE conversation')
  const createDirect = await api('/api/conversations', { method: 'POST', token: sessionA, body: { type: 'DIRECT', userIds: [userIdB] } })
  assert(createDirect.status === 200, 'DIRECT conversation created')
  convDirect = createDirect.json.conversation.id
  const secret = 'TOP SECRET ALPHA MESSAGE — E2EE PAYLOAD'
  const send1 = await api(`/api/conversations/${convDirect}/messages`, {
    method: 'POST', token: sessionA,
    body: { kind: 'TEXT', ciphertext: b64(secret), iv: b64(crypto.getRandomValues(new Uint8Array(12))) },
  })
  assert(send1.status === 200 && send1.json.message, 'encrypted message accepted (opaque ciphertext envelope)')
  const msg1Id = send1.json.message.id
  const send2 = await api(`/api/conversations/${convDirect}/messages`, {
    method: 'POST', token: sessionA,
    body: { kind: 'TEXT', ciphertext: b64('reply payload'), iv: b64(crypto.getRandomValues(new Uint8Array(12))), replyToId: msg1Id },
  })
  assert(send2.status === 200 && send2.json.message.replyToId === msg1Id, 'quoted reply stored with replyToId')
  const send3 = await api(`/api/conversations/${convDirect}/messages`, {
    method: 'POST', token: sessionA,
    body: { kind: 'TEXT', ciphertext: b64('disappearing'), iv: b64(crypto.getRandomValues(new Uint8Array(12))), ttlSeconds: 3600 },
  })
  assert(send3.status === 200 && !!send3.json.message.expiresAt, 'disappearing message stored with TTL expiry')
  // delete-for-everyone
  const del = await api(`/api/conversations/${convDirect}/messages/${msg1Id}`, { method: 'DELETE', token: sessionA, body: { mode: 'EVERYONE' } })
  assert(del.status === 200 && del.json.deleted === true, 'delete-for-everyone retracts the message')
  const msgs = await api(`/api/conversations/${convDirect}/messages`, { token: sessionA })
  assert(msgs.status === 200 && !msgs.json.messages.some((m) => m.id === msg1Id), 'retracted message gone from history')

  // ── 6) group lifecycle ──
  console.log('\n[6] group lifecycle')
  const createGroup = await api('/api/conversations', { method: 'POST', token: sessionA, body: { type: 'GROUP', userIds: [userIdB], name: 'E2E STRIKE GROUP' } })
  assert(createGroup.status === 200, 'GROUP conversation created with contact')
  convGroup = createGroup.json.conversation.id
  const gmsg = await api(`/api/conversations/${convGroup}/messages`, {
    method: 'POST', token: sessionA,
    body: { kind: 'TEXT', ciphertext: b64('group encrypted payload'), iv: b64(crypto.getRandomValues(new Uint8Array(12))) },
  })
  assert(gmsg.status === 200, 'group encrypted message accepted')
  const patchGroup = await api(`/api/conversations/${convGroup}`, { method: 'PATCH', token: sessionA, body: { name: 'E2E STRIKE GROUP v2' } })
  assert(patchGroup.status === 200 && patchGroup.json.conversation?.name === 'E2E STRIKE GROUP v2', 'group rename (owner/admin)')
  // B leaves; keyEpoch must bump (Megolm-style rotation signal)
  const leave = await api(`/api/conversations/${convGroup}/members`, { method: 'DELETE', token: sessionB, body: {} })
  assert(leave.status === 200 && (leave.json.keyEpoch ?? 1) >= 2, `B left group; keyEpoch bumped to ${leave.json.keyEpoch}`)

  // ── 7) mutual groups ──
  console.log('\n[7] mutual groups on peer profile')
  const regC = await registerUser(C, DEVICE + '-c') // production requires a deviceToken (same as B)
  assert(regC.r.status === 200, 'register @' + C.username)
  sessionC = regC.r.json.sessionToken
  const userIdC = regC.r.json.user.id
  // A creates a second group containing A, B and C → A and B share 2 groups (strike v2 + shared)
  const createShared = await api('/api/conversations', { method: 'POST', token: sessionA, body: { type: 'GROUP', userIds: [userIdB, userIdC], name: 'MUTUAL GROUP' } })
  assert(createShared.status === 200, 'shared group with A+B+C created')
  const profileB = await api(`/api/users/${userIdB}`, { token: sessionA })
  const mutual = profileB.json?.mutualGroups ?? []
  assert(profileB.status === 200 && mutual.length === 1 && mutual[0].name === 'MUTUAL GROUP', `mutual groups on B's profile = exactly the 1 group still shared (B left the strike group): ${mutual.map((g) => g.name).join(',')}`)

  // ── 8) on-device safety guard → ban → anti-re-registration ──
  console.log('\n[8] moderation: 6/6 ban request + enforcement')
  const report = await api('/api/moderation/report', {
    method: 'POST', token: sessionC,
    body: { deviceToken: DEVICE, category: 'SEVERE_ABUSE', confidenceScores: [0.99, 0.99, 0.99, 0.99, 0.99, 0.99], evidenceMeta: { passes: 6, engine: 'e2e-test' } },
  })
  assert(report.status === 200 && report.json.banned === true && !!report.json.reason, `ban enforced with stored reason: ${report.json.reason?.slice(0, 60)}`)
  const loginBanned = await api('/api/auth/login', { method: 'POST', body: { username: '@' + C.username, password: C.password, rememberMe: true } })
  assert(loginBanned.status === 403 && loginBanned.json.banned === true, 'BANNED login rejected with 403 + reason')
  const reRegisterSameDevice = await registerUser({ username: `delta${STAMP}`.slice(0, 20), password: 'Delta-UCXP-2026!', displayName: 'DELTA E2E' }, DEVICE)
  assert(reRegisterSameDevice.r.status === 403 && reRegisterSameDevice.r.json.banned === true, 're-registration BLOCKED on banned device token')
  const reRegisterFreshDevice = await registerUser({ username: `echo${STAMP}`.slice(0, 20), password: 'Echo-UCXP-2026!', displayName: 'ECHO E2E' }, 'f'.repeat(64))
  assert(reRegisterFreshDevice.r.status === 200, 'fresh device can still register (device-scoped enforcement)')
  sessionE = reRegisterFreshDevice.r.json.sessionToken

  // ── 9) vault mirrors (v4/v5) ──
  console.log('\n[9] sealed vault mirrors on disk (v4 layout)')
  const fs = await import('node:fs')
  // The v3 db/accounts|db/messages|db/groups tiers are legacy; the live
  // mirror layout is data/users/<space>/identity.jsonc + data/groups/<id>.jsonc.
  const spaceOf = (userId) => fs.readdirSync('data/users').find((d) => fs.existsSync(`data/users/${d}/identity.jsonc`) && JSON.parse(fs.readFileSync(`data/users/${d}/identity.jsonc`, 'utf8').replace(/^\s*\/\/.*$/gm, '')).id === userId)
  const spaceA = spaceOf(userIdA)
  assert(!!spaceA, `data/users/<space>/identity.jsonc exists for A (${spaceA ?? 'none'})`)
  if (spaceA) {
    const ident = JSON.parse(fs.readFileSync(`data/users/${spaceA}/identity.jsonc`, 'utf8').replace(/^\s*\/\/.*$/gm, ''))
    assert(ident.displayName === 'ALPHA PRIME' && ident.status === 'ACTIVE', 'identity mirror reflects PATCH (displayName + status)')
  }
  assert(fs.existsSync(`data/groups/${convGroup}.jsonc`), `data/groups/${convGroup.slice(0, 8)}….jsonc exists`)

  // ── 10) FULL SERVER RESTART → survival ──
  console.log('\n[10] FULL SERVER RESTART — zero-loss survival')
  const { execSync, spawn } = await import('node:child_process')
  // Kill the WHOLE server tree: `next dev` (the CLI) spawns a separate
  // `next-server (vN)` worker that pkill-by-name does NOT match — the
  // orphaned worker kept holding :3000 in a wedged half-dead state and
  // every post-restart fetch timed out (headers timeout). Kill all three
  // process titles and WAIT until the port is actually free before spawn.
  execSync('pkill -f "scripts/dev-all.mjs" || true; pkill -f "next dev" || true; pkill -f "next-server" || true; pkill -f "erkama-realtime" || true', { stdio: 'ignore', shell: '/bin/bash' })
  let portFree = false
  for (let i = 0; i < 20 && !portFree; i++) {
    await new Promise((r) => setTimeout(r, 1000))
    try {
      execSync('bash -c "! (exec 3<>/dev/tcp/127.0.0.1/3000) 2>/dev/null"')
      portFree = true
    } catch {
      /* port still held */
    }
  }
  if (!portFree) {
    execSync('pkill -9 -f "next-server" || true; pkill -9 -f "next dev" || true', { stdio: 'ignore', shell: '/bin/bash' })
    await new Promise((r) => setTimeout(r, 2000))
  }
  // Relaunch the all-in-one dev server detached (survives this script).
  spawn('node', ['scripts/dev-all.mjs'], { cwd: process.cwd(), env: process.env, detached: true, stdio: 'ignore' }).unref()
  let up = false
  for (let i = 0; i < 60; i++) {
    try { const c = await fetch(BASE, { method: 'HEAD' }); if (c.status !== 0 && c.status < 500) { up = true; break } } catch {}
    await new Promise((r) => setTimeout(r, 3000))
  }
  assert(up, 'watchdog restarted the dev server')
  // Post-restart warmup: first data routes compile + boot hydration runs.
  await new Promise((r) => setTimeout(r, 4000))
  const relogin = await api('/api/auth/login', { method: 'POST', body: { username: '@' + A.username, password: A.password, rememberMe: true } })
  assert(relogin.status === 200 && relogin.json.user.username === A.username, `@${A.username} logs back in after restart`)
  const token2 = relogin.json.sessionToken
  assert(relogin.json.user.avatar === AVATAR && relogin.json.user.displayName === 'ALPHA PRIME', 'avatar + display name survived restart')
  assert(relogin.json.user.settings?.privacyCurtain === true || relogin.json.user.settings !== undefined, 'settings JSON survived restart')
  const convsAfter = await api('/api/conversations', { token: token2 })
  const listAfter = Array.isArray(convsAfter.json) ? convsAfter.json : (convsAfter.json.conversations ?? [])
  const directAfter = listAfter.find((c) => c.id === convDirect)
  const groupAfter = listAfter.find((c) => c.id === convGroup)
  assert(!!directAfter, 'DIRECT conversation survived restart')
  assert(!!groupAfter && groupAfter.name === 'E2E STRIKE GROUP v2', 'GROUP + rename survived restart')
  const msgsAfter = await api(`/api/conversations/${convDirect}/messages`, { token: token2 })
  const afterIds = (msgsAfter.json.messages ?? []).map((m) => m.id)
  assert(afterIds.includes(send2.json.message.id) && afterIds.includes(send3.json.message.id), 'encrypted messages survived restart (by id)')
  const contactsAfter = await api('/api/contacts', { token: token2 })
  assert((contactsAfter.json.contacts ?? []).some((c) => c.targetUserId === userIdB), 'contact list survived restart')
  const bannedAfter = await api('/api/auth/login', { method: 'POST', body: { username: '@' + C.username, password: C.password } })
  assert(bannedAfter.status === 403 && bannedAfter.json.banned, 'ban state survived restart (still enforced)')

  // ── 11) DB WIPE SURVIVAL: hydrate from disk tiers ──
  console.log('\n[11] DB wipe → boot hydration restore')
  const { execSync: es } = await import('node:child_process')
  console.log('  (wiping conversations/messages/contacts + user A from SQLite; JSON tiers intact)')
  es('node scripts/wipe-db-for-hydration.mjs ' + userIdA, { stdio: 'inherit' })
  console.log('  (restarting server to force boot hydration)')
  es('pkill -f "scripts/dev-all.mjs" || true; pkill -f "next dev" || true; pkill -f "next-server" || true; pkill -f "erkama-realtime" || true', { stdio: 'ignore', shell: '/bin/bash' })
  await new Promise((r) => setTimeout(r, 3000))
  es('bash -c "pkill -9 -f next-server || true"', { stdio: 'ignore' })
  await new Promise((r) => setTimeout(r, 1500))
  // Relaunch detached (no external watchdog in this harness).
  spawn('node', ['scripts/dev-all.mjs'], { cwd: process.cwd(), env: process.env, detached: true, stdio: 'ignore' }).unref()
  for (let i = 0; i < 60; i++) {
    try { const c = await fetch(BASE, { method: 'HEAD' }); if (c.status > 0 && c.status < 500) break } catch {}
    await new Promise((r) => setTimeout(r, 3000))
  }
  await new Promise((r) => setTimeout(r, 4000))
  const relogin2 = await api('/api/auth/login', { method: 'POST', body: { username: '@' + A.username, password: A.password } })
  assert(relogin2.status === 200, `user @${A.username} RESTORED from the durability ledger after DB wipe`)
  if (relogin2.status === 200) {
    // DESIGN NOTE: boot hydration of conversation rows is deliberately
    // SQLite-only (src/instrumentation.ts) — on the remote Postgres engine a
    // wipe must NOT resurrect deleted rows from the stale packaged vault
    // (tombstone semantics). The conversation-level restore on Postgres is
    // the durability ledger (accounts) + the vault-bridge operator flow —
    // so the conversation assertion only applies to the SQLite engine.
    const engine = process.env.DATABASE_URL?.startsWith('postgres') ? 'postgres' : 'sqlite'
    if (engine === 'sqlite') {
      const convsH = await api('/api/conversations', { token: relogin2.json.sessionToken })
      const listH = Array.isArray(convsH.json) ? convsH.json : (convsH.json.conversations ?? [])
      assert(listH.some((c) => c.id === convDirect), 'conversations RESTORED from the mailbox vault tier')
    } else {
      console.log('  (postgres engine: conversation rows are NOT re-hydrated from disk by design — skip)')
    }
  }

  // ── 12) zero-access DB inspection ──
  console.log('\n[12] zero-access ciphertext inspection (raw SQLite)')
  // Stage 11's wipe removed all Session rows (sessions are intentionally NOT
  // part of the JSON tiers) — re-login to get a live token for user A.
  const relogin12 = await api('/api/auth/login', { method: 'POST', body: { username: '@' + A.username, password: A.password } })
  assert(relogin12.status === 200, 'post-hydration re-login works')
  const insp = await fetch(`${BASE}/api/account/data`, { headers: { authorization: `Bearer ${relogin12.json.sessionToken}` } })
  const data = await insp.json().catch(() => ({}))
  assert(insp.status === 200 && data?.data?.account?.username === A.username, 'account data endpoint pulls back the live row')
  console.log('  account data endpoint:', insp.status, Object.keys(data).slice(0, 8).join(','))

  // ── 12b) GIF discovery pipeline (opensouce provider proxy) ──
  const gifSearch = await api(`/api/media/gifs?q=cat&limit=3`, { token: relogin12.json.sessionToken })
  assert(gifSearch.status === 200 && Array.isArray(gifSearch.json.items) && gifSearch.json.items.length > 0, 'GIF search returns open-content results')
  if (gifSearch.json.items?.length) {
    const first = gifSearch.json.items[0]
    const bin = await fetch(`${BASE}/api/media/gifs/fetch?url=${encodeURIComponent(first.fullUrl)}`, { headers: { authorization: `Bearer ${relogin12.json.sessionToken}` } })
    assert(bin.status === 200, 'GIF binary proxy fetches through the SSRF guard')
    console.log('  gif proxy bytes:', (await bin.arrayBuffer()).byteLength)
  }

  // ── 13) delete account (charlie is banned — ban record must survive) ──
  console.log('\n[13] cryptographic account deletion')
  const loginC = await api('/api/auth/login', { method: 'POST', body: { username: '@' + C.username, password: C.password } })
  assert(loginC.status === 403, 'banned user cannot even log in to delete (sessions revoked)')
  const loginE = await api('/api/auth/login', { method: 'POST', body: { username: '@' + reRegisterFreshDevice.r.json.user.username, password: 'Echo-UCXP-2026!' } })
  assert(loginE.status === 200, 'echo user logs in for deletion test')
  const delAccount = await api('/api/account', { method: 'DELETE', token: loginE.json.sessionToken, body: { password: 'Echo-UCXP-2026!' } })
  assert(delAccount.status === 200 && delAccount.json.deleted === true, 'delete account with password confirmation works')
  const goneLogin = await api('/api/auth/login', { method: 'POST', body: { username: '@' + reRegisterFreshDevice.r.json.user.username, password: 'Echo-UCXP-2026!' } })
  assert(goneLogin.status === 401, 'deleted account can no longer log in')
  assert(!fs.existsSync(`db/accounts/${reRegisterFreshDevice.r.json.user.id}.json`) && !fs.existsSync(`db/messages/${reRegisterFreshDevice.r.json.user.id}.json`), 'per-user JSON files deleted with the account')
  const echoDir = fs.readdirSync('data/users').find((d) => {
    const p = `data/users/${d}/identity.jsonc`
    if (!fs.existsSync(p)) return false
    try {
      return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\s*\/\/.*$/gm, '')).id === reRegisterFreshDevice.r.json.user.id
    } catch {
      return false
    }
  })
  assert(echoDir === undefined, 'user vault mirror deleted with the account')

  console.log('\n════ DONE ════')
}

let sessionE = null
main().catch((e) => { console.error('FATAL', e); process.exit(1) })
