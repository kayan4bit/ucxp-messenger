// ─────────────────────────────────────────────────────────────
// OWNER-LEVEL OPERATION — reset the GHOST account password.
//
// The original password is unknowable (scrypt one-way hash; the server
// never saw plaintext). This script:
//   1. sets a NEW owner-chosen password (scrypt2$N$r$p$salt$hash — mirrors
//      src/lib/auth.ts hashPassword; legacy scrypt rows still verify)
//   2. clears the stale sealed vault (it is PBKDF2-sealed with the old
//      password and can never be opened again — the client re-provisions
//      a fresh E2EE identity at next login via /api/account/reprovision)
//   3. revokes every live session of the account
//   4. appends a hash-chained SYNC entry to AccountLedger + refreshes the
//      db/accounts/<id>.json disk snapshot, so the durability reconcile
//      restores the NEW credentials — the account stays permanent.
//
// Mirrors src/lib/account-durability.ts byte-for-byte (snapshot body key
// order, digest, chain hash) — server-side verifyChain() stays valid.
// ─────────────────────────────────────────────────────────────
import { createHash, randomBytes, scryptSync } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { PrismaClient } from '@prisma/client'

const USERNAME = process.argv[2] ?? 'ghost'
const NEW_PASSWORD = process.argv[3] ?? 'GHOST-UCXP-2026!'

const db = new PrismaClient()
const ACCOUNTS_DIR = path.join(process.cwd(), 'db', 'accounts')

function hashPassword(password) {
  // Mirrors src/lib/auth.ts hashPassword (scrypt2, N=2^15 — audit S-1).
  // maxmem is REQUIRED: Bun's OpenSSL caps scrypt memory (~32MB) and
  // N=2^15/r=8 needs exactly 32MB → MEMORY_LIMIT_EXCEEDED without it.
  const salt = randomBytes(16).toString('hex')
  const N = 2 ** 15
  const hash = scryptSync(password, salt, 64, { N, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }).toString('hex')
  return `scrypt2$${N}$8$1$${salt}$${hash}`
}

function verifyPasswordFormat(password, stored) {
  // Format-adaptive: scrypt2 (N=2^15) or legacy scrypt (defaults).
  const parts = stored.split('$')
  if (parts[0] === 'scrypt2') {
    const [, N, , , salt, hash] = parts
    if (!salt || !hash) return false
    return (
      scryptSync(password, salt, 64, { N: Number(N), r: 8, p: 1, maxmem: 64 * 1024 * 1024 }).toString('hex') === hash
    )
  }
  if (parts[0] === 'scrypt') {
    const [, salt, hash] = parts
    if (!salt || !hash) return false
    return scryptSync(password, salt, 64).toString('hex') === hash
  }
  return false
}

const u = await db.user.findUnique({ where: { username: USERNAME } })
if (!u) {
  console.error(`NO ACCOUNT WITH USERNAME "${USERNAME}" — nothing changed.`)
  process.exit(1)
}
if (u.isTest) {
  console.error('refusing: this is a test artifact account')
  process.exit(1)
}

console.log(`target: ${u.email} (@${u.username}) [${u.id}]`)

// 1) New credentials
const passwordHash = hashPassword(NEW_PASSWORD)
if (!verifyPasswordFormat(NEW_PASSWORD, passwordHash)) throw new Error('self-check failed')

// 2) Snapshot body — EXACT same field order as snapshotBody() in
//    account-durability.ts (digest must match server-side recompute).
const body = {
  version: 1,
  id: u.id,
  email: u.email,
  username: u.username,
  passwordHash,
  displayName: u.displayName,
  bio: u.bio,
  accent: u.accent,
  publicIdentityKey: u.publicIdentityKey,
  signingPublicKey: u.signingPublicKey,
  vaultBlob: null, // stale blob was sealed with the forgotten password — cleared
  vaultSalt: null,
  keyBackupBlob: u.keyBackupBlob,
  keyBackupSalt: u.keyBackupSalt,
  keyBackupHint: u.keyBackupHint,
  keyBackupAt: u.keyBackupAt ? u.keyBackupAt.toISOString() : null,
  settings: u.settings,
  isTest: u.isTest,
  createdAt: u.createdAt.toISOString(),
}
const digest = createHash('sha256').update(JSON.stringify(body)).digest('hex')
const snap = { ...body, digest }
const payload = JSON.stringify(snap)

// 3) Apply: credentials + vault clear + session purge + audit row
await db.user.update({
  where: { id: u.id },
  data: { passwordHash, vaultBlob: null, vaultSalt: null },
})
const revoked = await db.session.deleteMany({ where: { userId: u.id } })
await db.securityEvent.create({
  data: {
    userId: u.id,
    kind: 'KEY_ROTATION',
    detail: 'OWNER-LEVEL PASSWORD RESET — sealed vault cleared, fresh identity will be provisioned at next login',
  },
})

// 4) THE SIGNAL — hash-chained ledger SYNC + disk mirror
const last = await db.accountLedger.findFirst({
  where: { userId: u.id },
  orderBy: { createdAt: 'desc' },
})
const prevHash = last?.hash ?? 'GENESIS'
const hash = createHash('sha256').update(`${prevHash}|SYNC|${u.id}|${payload}`).digest('hex')
await db.accountLedger.create({
  data: { userId: u.id, email: u.email, username: u.username, kind: 'SYNC', payload, prevHash, hash },
})
await writeFile(path.join(ACCOUNTS_DIR, `${u.id}.json`), JSON.stringify(snap, null, 2), 'utf8')

// 5) Verify chain integrity for this account (server-side algorithm)
const rows = await db.accountLedger.findMany({ where: { userId: u.id }, orderBy: { createdAt: 'asc' } })
let prev = 'GENESIS'
let chainOk = true
for (const r of rows) {
  const expect = createHash('sha256').update(`${prev}|${r.kind}|${r.userId}|${r.payload}`).digest('hex')
  if (r.prevHash !== prev || r.hash !== expect) { chainOk = false; break }
  prev = r.hash
}

console.log(JSON.stringify({
  ok: true,
  account: `${u.email} (@${u.username})`,
  newPassword: NEW_PASSWORD,
  sessionsRevoked: revoked.count,
  vaultCleared: true,
  ledger: { entries: rows.length, chainOk, latestKind: 'SYNC' },
  diskSnapshot: `db/accounts/${u.id}.json`,
  nextLogin: 'sign in with @ghost + the new password — a fresh E2EE identity is provisioned automatically',
}, null, 2))

await db.$disconnect()
