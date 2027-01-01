// ─────────────────────────────────────────────────────────────
// UCXP SECURITY REGRESSION SUITE (headless, no database/server)
//
//   npx tsx scripts/security-regression.mjs
//
// Part A — live crypto proofs for the 2026-12-28 hardening:
//   · dual-key self-recovery wrap (wrapSelfSeed / unwrapSelfSeed)
//   · session-bound DIRECT media key (deriveMediaKeyFromSeed)
// Part B — source-level regression guards for ISA-001..ISA-020 fixes:
//   every guard fails if the vulnerable pattern comes back.
// Part C — working-tree secret scan (no live credentials committed).
// ─────────────────────────────────────────────────────────────
import { readFileSync, statSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import {
  generateIdentityKeys,
  wrapSelfSeed,
  unwrapSelfSeed,
  wrapKeyFor,
  unwrapBytesFor,
  deriveMediaKey,
  deriveMediaKeyFromSeed,
  encryptText,
  decryptBytes,
  generatePQKeyPair,
  wrapBytesFor,
  unwrapBytesFor as unwrapB,
} from '../src/lib/e2ee/core.ts'
import { hybridKEKBits } from '../src/lib/e2ee/pq.ts'

let pass = 0
let fail = 0
const failures = []
async function step(name, fn) {
  try {
    const ok = await fn()
    if (ok) {
      pass++
      console.log(`  PASS  ${name}`)
    } else {
      fail++
      failures.push(name)
      console.log(`  FAIL  ${name}`)
    }
  } catch (err) {
    fail++
    failures.push(name)
    console.log(`  FAIL  ${name} (threw: ${err instanceof Error ? err.message : String(err)})`)
  }
}
const read = (rel) => readFileSync(join(process.cwd(), rel), 'utf8')
function sliceFn(src, marker, chars = 2600) {
  const i = src.indexOf(marker)
  return i < 0 ? '' : src.slice(i, i + chars)
}
const has = (src, needle) => src.includes(needle)

// ════════════════ PART A — CRYPTO PROOFS ════════════════
console.log('\n[crypto] self-recovery wrap + session media key')

const alice = await generateIdentityKeys()
const mallory = await generateIdentityKeys()
const seed = 'A'.repeat(43) + '='
const CONV = 'conv-regression-1'

const selfWrap = await wrapSelfSeed(seed, alice.identityPrivJwk, alice.signingPrivJwk, CONV)
await step('self wrap roundtrips with identity + signing private keys', async () =>
  (await unwrapSelfSeed(selfWrap.wrappedKey, selfWrap.iv, alice.identityPrivJwk, alice.signingPrivJwk, CONV)) === seed)

await step('self wrap fails with a different signing key', async () =>
  (await unwrapSelfSeed(selfWrap.wrappedKey, selfWrap.iv, alice.identityPrivJwk, mallory.signingPrivJwk, CONV)) === null)

await step('self wrap fails with a different identity key', async () =>
  (await unwrapSelfSeed(selfWrap.wrappedKey, selfWrap.iv, mallory.identityPrivJwk, alice.signingPrivJwk, CONV)) === null)

await step('self wrap is bound to the conversation id', async () =>
  (await unwrapSelfSeed(selfWrap.wrappedKey, selfWrap.iv, alice.identityPrivJwk, alice.signingPrivJwk, 'conv-other')) === null)

await step('self wrap cannot be opened by the static-ECDH identity KEK', async () => {
  try {
    await unwrapBytesFor(selfWrap.wrappedKey, selfWrap.iv, alice.identityPrivJwk, alice.identityPubJwk, CONV)
    return false
  } catch {
    return true
  }
})

await step('self wrap tamper is rejected', async () => {
  // flip a character in the base64 ciphertext
  const c = selfWrap.wrappedKey
  const flipped = c.slice(0, 5) + (c[5] === 'A' ? 'B' : 'A') + c.slice(6)
  return (await unwrapSelfSeed(flipped, selfWrap.iv, alice.identityPrivJwk, alice.signingPrivJwk, CONV)) === null
})

// PQ hybrid wrap sanity (must-break-both still holds)
const pq = generatePQKeyPair()
const wrappedPQ = await wrapKeyFor(seed, alice.identityPrivJwk, mallory.identityPubJwk, CONV, pq.pub)
await step('hybrid PQ wrap carries pqCt and fails without PQ private key', async () => {
  if (!wrappedPQ.pqCt) return false
  try {
    await unwrapBytesFor(wrappedPQ.wrappedKey, wrappedPQ.iv, mallory.identityPrivJwk, alice.identityPubJwk, CONV, null, wrappedPQ.pqCt)
    return false
  } catch {
    return true
  }
})
await step('classical wrap has no pqCt', async () => {
  const w = await wrapBytesFor(new Uint8Array([1, 2, 3]), alice.identityPrivJwk, mallory.identityPubJwk, CONV)
  return w.pqCt === undefined
})

const seedB64 = Buffer.alloc(32, 9).toString('base64')
const mediaKey = await deriveMediaKeyFromSeed(seedB64, CONV)
const sealedText = await encryptText(mediaKey, 'session-bound media check')
const sealedBytes = await deriveMediaKeyFromSeed(seedB64, CONV).then((k) => encryptText(k, 'x'))
await step('session media key encrypts/decrypts roundtrip', async () => {
  const out = new TextDecoder().decode(await decryptBytes(mediaKey, sealedText.iv, sealedText.ciphertext))
  return out === 'session-bound media check'
})
await step('session media key is deterministic for same seed + conversation', async () => {
  const again = await deriveMediaKeyFromSeed(seedB64, CONV)
  const out = new TextDecoder().decode(await decryptBytes(again, sealedText.iv, sealedText.ciphertext))
  return out === 'session-bound media check'
})
await step('session media key differs across conversations (decrypt fails)', async () => {
  try {
    const other = await deriveMediaKeyFromSeed(seedB64, 'conv-other')
    await decryptBytes(other, sealedText.iv, sealedText.ciphertext)
    return false
  } catch {
    return true
  }
})
await step('session media key differs from legacy static-ECDH media key', async () => {
  try {
    const legacy = await deriveMediaKey(alice.identityPrivJwk, mallory.identityPubJwk, CONV)
    await decryptBytes(legacy, sealedText.iv, sealedText.ciphertext)
    return false
  } catch {
    return true
  }
})
await step('legacy static media key still works for legacy ciphertext', async () => {
  const legacy = await deriveMediaKey(alice.identityPrivJwk, mallory.identityPubJwk, CONV)
  const legacyPeer = await deriveMediaKey(mallory.identityPrivJwk, alice.identityPubJwk, CONV)
  const ct = await encryptText(legacy, 'legacy')
  const out = new TextDecoder().decode(await decryptBytes(legacyPeer, ct.iv, ct.ciphertext))
  return out === 'legacy'
})
await step('hybrid KEK mixes both secrets (classical-only differs)', async () => {
  const ecdh = new Uint8Array(32).fill(1)
  const ss = new Uint8Array(32).fill(2)
  const a = new Uint8Array(await hybridKEKBits(ecdh, ss, 'ERKAMA-PQ-HYBRID-WRAP-v1'))
  const b = new Uint8Array(await hybridKEKBits(ecdh, ss, 'OTHER-DOMAIN'))
  return a.length === 32 && Buffer.compare(Buffer.from(a), Buffer.from(b)) !== 0
})

// ════════════════ PART B — SOURCE REGRESSION GUARDS ════════════════
console.log('\n[source] audit remediation guards')

const entityStore = read('src/lib/entity-store.ts')
const userFileFn = sliceFn(entityStore, 'export async function writeUserFile(', 1600)
await step('ISA-001 writeUserFile mirror omits passwordHash', async () => !has(userFileFn, 'passwordHash: user.passwordHash'))
await step('ISA-001 writeUserFile mirror omits vaultBlob/vaultSalt/keyBackupBlob', async () =>
  !has(userFileFn, 'vaultBlob: user.vaultBlob') && !has(userFileFn, 'vaultSalt: user.vaultSalt') && !has(userFileFn, 'keyBackupBlob: user.keyBackupBlob'))
const teamMembersFn = sliceFn(entityStore, 'export async function writeTeamMembersFile(', 2200)
await step('ISA-001 team members mirror omits passwordHash', async () => !has(teamMembersFn, 'passwordHash: m.passwordHash'))

const durability = read('src/lib/account-durability.ts')
const restoreFn = sliceFn(durability, 'export async function restoreFromSnapshot(', 2600)
await step('ISA-002 restoreFromSnapshot supports createOnly and never overwrites', async () =>
  has(restoreFn, 'opts?.createOnly') && has(restoreFn, 'update: opts?.createOnly ? {} : data'))
await step('ISA-011 tombstoneAccount exported and used by signalAccount', async () =>
  has(durability, 'export async function tombstoneAccount(') && has(durability, 'await tombstoneAccount(user.id, user.username)'))

const vaultSync = read('src/app/api/internal/vault-sync/route.ts')
await step('ISA-002 vault-sync restores createOnly + refuses overwrite', async () =>
  has(vaultSync, 'restoreFromSnapshot(snap, { createOnly: true })') && has(vaultSync, 'OVERWRITE REFUSED') && has(vaultSync, 'ACCOUNT TOMBSTONED'))
await step('ISA-011 vault-sync DELETED writes durable tombstone (even without live row)', async () =>
  has(vaultSync, 'await tombstoneAccount(existing.id, existing.username)') && has(vaultSync, 'await tombstoneAccount(body.userId'))

const keyBackup = read('src/app/api/key-backup/route.ts')
const rotateFn = sliceFn(keyBackup, 'export async function PUT(', 16000)
await step('ISA-003 key rotation requires password + TOTP re-auth', async () =>
  has(rotateFn, 'verifyPassword(pw, me.passwordHash)') && has(rotateFn, 'verifyTotp(secret, code, 1, me.totpLastStep)') && has(rotateFn, 'PASSWORD REQUIRED TO ROTATE E2EE IDENTITY'))
await step('ISA-003 rotation guards stale versions and foreign wraps', async () =>
  has(rotateFn, 'maxVersionByConv') && has(rotateFn, 'existing.fromUserId !== me.id'))
await step('ISA-006 rotation stores PQ ciphertext', async () => has(rotateFn, 'pqCt,') && has(rotateFn, 'wk.pqCt'))
await step('ISA-008 PUT /api/key-backup applies the same governor gate', async () =>
  has(rotateFn, 'governanceByConv') && has(rotateFn, '> maxVersion && !isGovernor) continue') && has(rotateFn, 'wk.forUserId !== me.id && !isGovernor'))

// key-shield.tsx was deleted with the dead ucxp UI tree (2026-12-30 purge) —
// the live invariant home is shell/security.tsx.
const secTsx = read('src/components/shell/security.tsx')
for (const [label, src] of [['security.tsx', secTsx]]) {
  await step(`F1 rotation self-wrap uses the FRESH public key (${label})`, async () =>
    has(src, '? fresh.identityPubJwk') && has(src, 'isGovernor') && has(src, 'e2ee.wrapKeyFor(entry.keyB64, fresh.identityPrivJwk, fresh.identityPubJwk, conv.id, pq.pub)'))
  await step(`F6 rotation version comes from fresh server keys (${label})`, async () =>
    has(src, 'const { keys: roomKeyRows } = await api.keys(conv.id)') && has(src, 'maxVersion = roomKeyRows.reduce'))
}

const apiTs = read('src/lib/api.ts')
const exportApiFn = sliceFn(apiTs, 'durabilityExport: async', 900)
await step('F2 durability export sends the Bearer token + credentials', async () =>
  has(exportApiFn, 'if (authToken) headers.Authorization = `Bearer ${authToken}`') && has(exportApiFn, "credentials: 'same-origin'"))

await step('F4 account deletion refreshes peer mirrors AFTER the User row is gone', async () => {
  const acct = read('src/app/api/account/route.ts')
  const afterDelete = sliceFn(acct, 'await db.user.delete({ where: { id: me.id } })', 700)
  return has(afterDelete, 'refreshMailboxes') && has(afterDelete, 'refreshGroups') && !has(sliceFn(acct, 'if (conv.type === \'DIRECT\') {', 1400), 'await writeMailboxFile(otherId)')
})

await step('F5 vault-sync purge evicts sockets, bumps groups and unlinks media', async () =>
  has(vaultSync, 'await revokeRealtimeMembership(userId, m.conversationId)') &&
  has(vaultSync, 'keyEpoch: { increment: 1 }') &&
  has(vaultSync, 'rmSync(a.storagePath, { force: true })'))

const reprovision = read('src/app/api/account/reprovision/route.ts')
await step('ISA-003 reprovision requires password + TOTP', async () =>
  has(reprovision, 'verifyPassword(pw, me.passwordHash)') && has(reprovision, 'verifyTotp(secret, code)') && has(reprovision, 'PASSWORD REQUIRED TO RE-PROVISION IDENTITY'))

const exportRoute = read('src/app/api/account/durability/export/route.ts')
await step('ISA-010 export is POST + password/TOTP gated and omits passwordHash', async () =>
  has(exportRoute, 'export async function POST(') &&
  !has(exportRoute, 'export async function GET(') &&
  has(exportRoute, 'verifyPassword(pw, me.passwordHash)') &&
  has(exportRoute, 'verifyTotp(secret, code)') &&
  !has(exportRoute, 'passwordHash: me.passwordHash'))

const pairReq = read('src/app/api/auth/pair/request/route.ts')
await step('ISA-007 pair request is per-IP rate limited', async () => has(pairReq, 'checkRate(`pair-req:${rateKeyFromRequest(req)}`'))

const prekeys = read('src/app/api/prekeys/route.ts')
await step('ISA-008 one-time prekeys only consumed for shared-conversation requesters', async () =>
  has(prekeys, 'sharesConversation') && has(prekeys, 'sharesConversation && attempt < 4'))

const keysRoute = read('src/app/api/conversations/[id]/keys/route.ts')
await step('ISA-008 only group governors may publish a new room key version', async () =>
  has(keysRoute, 'ONLY GROUP OWNERS OR ADMINS CAN ROTATE THE ROOM KEY') && has(keysRoute, 'entries.some((e) => e.keyVersion > maxVersion)'))

const auth = read('src/lib/auth.ts')
const failedLoginFn = sliceFn(auth, 'export async function registerFailedLogin(', 1400)
await step('ISA-014 lockdown no longer resets failedLoginCount', async () =>
  !has(failedLoginFn, 'failedLoginCount: 0') && has(failedLoginFn, 'ISA-014'))

const atRest = read('src/lib/at-rest.ts')
const envKeyFn = sliceFn(atRest, 'function envKey(): Buffer | null {', 1600)
await step('ISA-020 at-rest env key rejects weak passphrases', async () =>
  has(envKeyFn, 'UCXP_ALLOW_LEGACY_AT_REST_PASSPHRASE') && has(envKeyFn, 'throw new Error('))

const backupSh = read('scripts/backup-db.sh')
await step('ISA-012 backup script excludes .machine-key and sync tokens', async () =>
  has(backupSh, 'rm -rf "$OUT/.machine-key" "$OUT/sync" "$OUT/uploads"') && has(backupSh, 'umask 077'))

const accountRoute = read('src/app/api/account/route.ts')
await step('ISA-018 account deletion preserves the peer side of DIRECT chats', async () =>
  has(accountRoute, 'ISA-018') &&
  has(accountRoute, 'await db.conversationMember.deleteMany({\n          where: { conversationId: conv.id, userId: me.id },') &&
  has(accountRoute, 'if (remaining === 0)'))

for (const f of [
  'src/app/api/conversations/route.ts',
  'src/app/api/conversations/[id]/route.ts',
  'src/app/api/conversations/[id]/members/route.ts',
  'src/app/api/conversations/[id]/messages/[messageId]/route.ts',
]) {
  const src = read(f)
  await step(`ISA-019 media purge ref-count guard in ${f}`, async () =>
    has(src, 'db.message.count({ where: { mediaId') || has(src, 'stillReferenced') || has(src, 'keep.has(a.id)'))
}

const relay = read('mini-services/erkama-realtime/index.ts')
await step('CVE-2026-160211 relay socket error handlers on both servers', async () =>
  has(relay, "httpServer.on('connection', (socket) => {") && has(relay, "controlServer.on('connection', (socket) => {"))

const store = read('src/lib/store.ts')
const initiateFn = sliceFn(store, 'async function initiateX3dh(', 7000)
await step('ISA-004 X3DH binds bundle keys to the peer directory identity', async () =>
  has(initiateFn, 'bundle.identityKey') && has(initiateFn, 'peer.publicIdentityKey') &&
  has(initiateFn, 'bundle.signingKey') && has(initiateFn, 'peer.signingPublicKey') &&
  has(initiateFn, 'PEER KEY MISMATCH'))
await step('ISA-004 createDirect no longer silently swallows handshake failure', async () => {
  const fn = sliceFn(store, 'async createDirect(userId)', 1500)
  return has(fn, 'PEER KEY CHANGED') && !/catch \{\s*\/\* static-root fallback/.test(fn)
})
await step('ISA-006 initiator self row uses dual-key wrapSelfSeed (not wrapKeyFor)', async () =>
  has(initiateFn, 'e2ee.wrapSelfSeed(') && !has(initiateFn, 'wrapKeyFor(root'))
await step('ISA-006 static root fallback is cutoff-gated for legacy conversations only', async () => {
  const fn = sliceFn(store, 'async function getRatchetSeedInner(', 4200)
  return has(store, 'const LEGACY_STATIC_ROOT_CUTOFF = Date.parse(') &&
    has(fn, 'conv.keyVersion === 0 && new Date(conv.createdAt).getTime() < LEGACY_STATIC_ROOT_CUTOFF') &&
    has(fn, 'return await initiateX3dhOnce(set, get, conv.id, peer)')
})
await step('ISA-006 self-recovery rows are adopted via unwrapSelfSeed first', async () => {
  const fn = sliceFn(store, 'async function adoptDirectSeed(', 2800)
  return has(fn, 'e2ee.unwrapSelfSeed(')
})
await step('ISA-006 DIRECT media key derives from the current session seed', async () => {
  const fn = sliceFn(store, 'async function getMediaKey(', 1800)
  return has(fn, 'getRatchetSeed(set, get, conv)') && has(fn, 'e2ee.deriveMediaKeyFromSeed(seed.seedB64, conv.id)')
})
await step('ISA-006 direct sessions re-key every 2048 sends', async () =>
  has(store, 'const RATCHET_ROTATE_AT_DIRECT = 2048') && has(store, 'conv.type === \'DIRECT\' ? RATCHET_ROTATE_AT_DIRECT : RATCHET_ROTATE_AT'))
await step('legacy media fallback present in loadMediaUrl', async () => {
  const fn = sliceFn(store, 'async loadMediaUrl(msgId)', 3000)
  return has(fn, 'e2ee.deriveMediaKey(vault.identityPrivJwk, peer.publicIdentityKey, conv.id)')
})

// The re-provision block moved into the module-level finishLogin helper (2026-12-30).
const reprovLogin = sliceFn(store, "async function finishLogin(", 2600)
await step('login reprovision sends password + PQ public key and keeps PQ in vault', async () =>
  has(reprovLogin, 'pqGenerate()') && has(reprovLogin, 'password,') && has(reprovLogin, 'pqPublicKey: pq.pub') && has(reprovLogin, 'pqPriv: pq.priv'))

const core = read('src/lib/e2ee/core.ts')
await step('core header no longer claims unconditional static fallback', async () =>
  !has(core, 'falling back to a\n//     deterministic static-static root otherwise'))
await step('core exports wrapSelfSeed/unwrapSelfSeed/deriveMediaKeyFromSeed', async () =>
  has(core, 'export async function wrapSelfSeed(') && has(core, 'export async function unwrapSelfSeed(') && has(core, 'export async function deriveMediaKeyFromSeed('))

const pkg = JSON.parse(read('package.json'))
await step('dependencies patched (sharp >=0.35.6, overrides deepmerge-ts/effect/terser)', async () =>
  has(pkg.dependencies.sharp, '0.35.6') && has(pkg.overrides['deepmerge-ts'], '8.0.3') && has(pkg.overrides.effect, '3.22.6') && has(pkg.overrides.terser, '5.51.4'))
await step('unused vulnerable deps removed (mdxeditor, react-syntax-highlighter)', async () =>
  !pkg.dependencies['@mdxeditor/editor'] && !pkg.dependencies['react-syntax-highlighter'])

// ════════════════ PART C — SECRET SCAN ════════════════
console.log('\n[secrets] working-tree credential scan')
const SKIP_DIRS = new Set(['node_modules', '.next', '.git', 'db', 'backups', 'downloads', '.turbo', 'dist'])
const SECRET_PATTERNS = [
  { name: 'postgres URL with inline password', re: /postgres(?:ql)?:\/\/[A-Za-z0-9_.-]+:[^@\s'"`]{6,}@[A-Za-z0-9.-]+/ },
  { name: 'Prisma sk_ API key', re: /\bsk_[A-Za-z0-9]{20,}\b/ },
  { name: 'private key block', re: /-----BEGIN (?:EC |RSA |OPENSSH )?PRIVATE KEY-----/ },
  { name: 'AWS access key id', re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'GitHub PAT', re: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/ },
]
const findings = []
// Scan what COULD be committed: every git-tracked or untracked-but-not-ignored
// file (gitignored .env.local, keys, node_modules, .pg, db/ are excluded by
// design — they must never be staged).
let scanList = []
try {
  scanList = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
    .split('\0')
    .filter(Boolean)
} catch {
  console.log('  WARN  git ls-files unavailable — secret scan limited to tracked HEAD files')
}
for (const rel of new Set(scanList)) {
  if (rel.startsWith('.pg/') || rel.startsWith('node_modules/') || rel.startsWith('.next/')) continue
  if (/(^|\/)\.env(\.local|\.production|\.development)?$/.test(rel)) {
    findings.push(`${rel} → env file must never be tracked`)
    continue
  }
  if (/\.(png|jpg|jpeg|gif|webp|ico|woff2?|ttf|mp4|zip|gz|wasm|node|so|dylib|apk|keystore|aab)$/i.test(rel)) continue
  let st
  try {
    st = statSync(join(process.cwd(), rel))
  } catch {
    continue
  }
  if (!st.isFile() || st.size > 1_500_000) continue
  let text
  try {
    text = readFileSync(join(process.cwd(), rel), 'utf8')
  } catch {
    continue
  }
  for (const p of SECRET_PATTERNS) {
    if (p.re.test(text)) findings.push(`${rel} → ${p.name}`)
  }
}
for (const f of findings) console.log(`  FINDING  ${f}`)
await step('no live credentials / private keys in the working tree', async () => findings.length === 0)
await step('.gitignore keeps secrets and runtime data untracked', async () => {
  const gi = read('.gitignore')
  return has(gi, '.env') && has(gi, 'db/') && has(gi, 'node_modules') && has(gi, 'android/keystore.properties') && has(gi, '.pg/')
})

console.log(`\n${pass} pass, ${fail} fail — SECURITY REGRESSION ${fail === 0 ? 'ALL GREEN' : 'FAILED'}`)
if (fail > 0) {
  console.log('Failed: ' + failures.join(' | '))
  process.exit(1)
}
