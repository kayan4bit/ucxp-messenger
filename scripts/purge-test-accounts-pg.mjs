// UCXP — Postgres-primary test-account purge (one command, operator-run).
//
//   node scripts/purge-test-accounts-pg.mjs <postgres-url>                    # DRY RUN
//   node scripts/purge-test-accounts-pg.mjs <postgres-url> --apply            # purge isTest accounts
//   node scripts/purge-test-accounts-pg.mjs <postgres-url> --only a,b --apply # purge exact handles
//
// SAFETY (2027-01-01 live wipe): the previous version purged EVERY account
// not on a hardcoded KEEP list. When it was run against production around
// the dot-matrix deploy, the live roster dropped to exactly the four KEEP
// accounts (memo, ucxpproject, kay, nova) and every newer account was
// deleted. Targets are now ONLY:
//   • accounts flagged isTest=true, and
//   • handles named explicitly with --only.
// The owner roster (ucxpproject, ucxpofficial, kay, nova, memo) plus --keep
// handles are never targets. Rows without a username are never deleted.
// Deletion still writes tombstones first (latest DELETED ledger entry wins
// in every future sync merge), with a full manual cascade in FK-safe order.
//
// Why this exists: the old cleanup script was written for the SQLite era
// (db/accounts, db/messages JSON tiers) and its KEEP list did not match
// the Postgres-primary roster. This one is idempotent, prints a full plan
// in dry-run, and reports the database size before/after so the 2 GB
// plan headroom is visible at a glance.
import { createHash } from 'node:crypto'
import pg from 'pg'
import { OWNER_KEEP_HANDLES, selectPurgeTargets } from './lib/data-safety.mjs'

const args = process.argv.slice(2)
const APPLY = args.includes('--apply')
let url = null
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--keep' || args[i] === '--only') {
    i++
    continue
  }
  if (!args[i].startsWith('--') && !url) url = args[i]
}
const listArg = (flag) => {
  const idx = args.indexOf(flag)
  return idx >= 0 ? args[idx + 1].split(',').map((s) => s.trim().toLowerCase()).filter(Boolean) : []
}
const EXTRA_KEEP = listArg('--keep')
const ONLY = listArg('--only')

if (!url) {
  console.error('usage: node scripts/purge-test-accounts-pg.mjs <postgres-url> [--apply] [--only a,b] [--keep u1,u2]')
  process.exit(1)
}

const KEEP = new Set([...OWNER_KEEP_HANDLES, ...EXTRA_KEEP])

const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } })
const q = (text, params) => client.query(text, params)

async function tableCount(table) {
  try {
    const r = await q(`SELECT count(*)::int AS n FROM "${table}"`)
    return r.rows[0].n
  } catch {
    return '?'
  }
}

try {
  await client.connect()

  const sizeBefore = (await q(`SELECT pg_size_pretty(pg_database_size(current_database())) AS s`)).rows[0].s
  const users = (await q(`SELECT id, username, "displayName", "isTest" FROM "User" ORDER BY "createdAt"`)).rows
  const selection = selectPurgeTargets(users, { only: ONLY, keep: EXTRA_KEEP })
  if (selection.protectedRequested.length > 0) {
    console.error(`REFUSING: protected real accounts cannot be purged by this script: ${selection.protectedRequested.map((h) => '@' + h).join(', ')}`)
    process.exit(1)
  }
  for (const handle of selection.missing) console.warn(`WARN: --only @${handle} does not exist in this database`)
  const all = selection.targets
  const keep = selection.kept

  console.log(`DB size: ${sizeBefore}`)
  console.log(`KEEP (${keep.length}): ${keep.map((u) => '@' + (u.username ?? '(no-username)')).join(', ')}`)
  console.log(`PURGE (${all.length}): ${all.map((u) => '@' + (u.username ?? '(no-username)')).join(', ') || '(none)'}`)
  if (!APPLY) console.log('\nDRY RUN — pass --apply to execute.')
  const ids = all.map((u) => u.id)
  if (ids.length === 0) {
    console.log('nothing to purge (no isTest accounts and no --only handles).')
    process.exit(0)
  }

  // What will be deleted (plan preview — also computed in apply mode for the report)
  const inList = ids.map((_, i) => `$${i + 1}`).join(',')
  const memberRows = (await q(`SELECT "conversationId", "userId" FROM "ConversationMember"`)).rows
  const convMembers = new Map()
  for (const m of memberRows) {
    if (!convMembers.has(m.conversationId)) convMembers.set(m.conversationId, [])
    convMembers.get(m.conversationId).push(m.userId)
  }
  // conversations with NO member rows at all are orphans too
  const allConvIds = (await q(`SELECT "id" FROM "Conversation"`)).rows.map((r) => r.id)
  for (const cid of allConvIds) if (!convMembers.has(cid)) convMembers.set(cid, [])
  const doomedIds = new Set(ids)
  const doomedConvs = [...convMembers.entries()]
    .filter(([, members]) => members.length > 0 && members.every((id) => doomedIds.has(id)))
    .map(([cid]) => cid)
  // Orphan conversations (zero live members — leftovers from earlier
  // account purges) ride the same wave.
  const orphanConvs = [...convMembers.entries()]
    .filter(([, members]) => members.length === 0)
    .map(([cid]) => cid)

  console.log(`doomed conversations (no keeper is a member): ${doomedConvs.length}`)
  console.log(`orphan conversations (zero members): ${orphanConvs.length}`)

  if (!APPLY) {
    for (const u of all) console.log(`  would purge @${u.username ?? '(no-username)'} "${u.displayName}" (${u.id})`)
    process.exit(0)
  }

  // ── APPLY ────────────────────────────────────────────────────
  // Tombstones FIRST (account-durability contract), then cascade.
  for (const u of all) {
    const body = JSON.stringify({ v: 1, id: u.id, username: u.username, reason: 'test-account-purge' })
    const hash = createHash('sha256').update(`GENESIS|DELETED|${u.id}|${body}`).digest('hex')
    await q(
      `INSERT INTO "AccountLedger" ("id","userId","username","kind","payload","prevHash","hash","createdAt")
       VALUES (concat('tomb-', md5(random()::text)), $1, $2, 'DELETED', $3, 'GENESIS', $4, now())`,
      [u.id, u.username, body, hash],
    ).catch((e) => console.log(`  tombstone insert skipped for @${u.username}: ${e.message}`))
  }

  for (const cid of doomedConvs) {
    await q(`DELETE FROM "ConversationKey" WHERE "conversationId" = $1`, [cid])
    await q(`DELETE FROM "Message" WHERE "conversationId" = $1`, [cid])
    await q(`DELETE FROM "ConversationMember" WHERE "conversationId" = $1`, [cid])
    await q(`DELETE FROM "Conversation" WHERE "id" = $1`, [cid]).catch(() => {})
  }

  for (const cid of orphanConvs) {
    await q(`DELETE FROM "ConversationKey" WHERE "conversationId" = $1`, [cid]).catch(() => {})
    await q(`DELETE FROM "Message" WHERE "conversationId" = $1`, [cid]).catch(() => {})
    await q(`DELETE FROM "Conversation" WHERE "id" = $1`, [cid]).catch(() => {})
    console.log(`  purged orphan conversation ${cid}`)
  }

  for (const u of all) {
    const id = u.id
    // FK-safe manual cascade (SQLite-era script order, extended for the
    // Postgres schema's extra tables)
    await q(`DELETE FROM "BanRecord" WHERE "userId" = $1`, [id]).catch(() => {})
    await q(`DELETE FROM "MediaAsset" WHERE "ownerId" = $1`, [id]).catch(() => {})
    await q(`DELETE FROM "UploadSession" WHERE "ownerId" = $1`, [id]).catch(() => {})
    await q(`DELETE FROM "Prekey" WHERE "userId" = $1`, [id]).catch(() => {})
    await q(`DELETE FROM "PushSubscription" WHERE "userId" = $1`, [id]).catch(() => {})
    await q(`DELETE FROM "KeyTransparencyEntry" WHERE "userId" = $1`, [id]).catch(() => {})
    await q(`DELETE FROM "SecurityEvent" WHERE "userId" = $1`, [id]).catch(() => {})
    await q(`DELETE FROM "Session" WHERE "userId" = $1`, [id]).catch(() => {})
    await q(`DELETE FROM "Contact" WHERE "ownerId" = $1 OR "targetUserId" = $1`, [id]).catch(() => {})
    await q(`DELETE FROM "BlockRecord" WHERE "ownerId" = $1 OR "targetUserId" = $1`, [id]).catch(() => {})
    await q(`DELETE FROM "PrivacySetting" WHERE "userId" = $1`, [id]).catch(() => {})
    await q(`DELETE FROM "WebAuthnCredential" WHERE "userId" = $1`, [id]).catch(() => {})
    await q(`DELETE FROM "Profile" WHERE "userId" = $1`, [id]).catch(() => {})
    await q(`DELETE FROM "PasswordResetToken" WHERE "userId" = $1`, [id]).catch(() => {})
    await q(`DELETE FROM "MatrixLink" WHERE "userId" = $1`, [id]).catch(() => {})
    await q(`DELETE FROM "PairingCode" WHERE "ownerId" = $1`, [id]).catch(() => {})
    await q(`DELETE FROM "StatusKey" WHERE "userId" = $1`, [id]).catch(() => {})
    await q(`DELETE FROM "StatusPost" WHERE "authorId" = $1`, [id]).catch(() => {})
    await q(`DELETE FROM "Message" WHERE "senderId" = $1`, [id]).catch(() => {})
    await q(`DELETE FROM "ConversationMember" WHERE "userId" = $1`, [id]).catch(() => {})
    // team-side rows (probe teams from e2e waves)
    await q(`DELETE FROM "TeamMember" WHERE "userId" = $1`, [id]).catch(() => {})
    await q(`DELETE FROM "TeamSession" WHERE "userId" = $1`, [id]).catch(() => {})
    await q(`DELETE FROM "TeamPushSubscription" WHERE "userId" = $1`, [id]).catch(() => {})
    await q(`DELETE FROM "TeamKeyWrap" WHERE "userId" = $1`, [id]).catch(() => {})
    // sessions first, then the user row itself
    const del = await q(`DELETE FROM "User" WHERE "id" = $1`, [id]).catch((e) => {
      console.log(`  direct user delete failed for @${u.username}: ${e.message} — trying ledger cleanup`)
      return null
    })
    if (del === null) {
      await q(`DELETE FROM "AccountLedger" WHERE "userId" = $1 AND kind <> 'DELETED'`, [id]).catch(() => {})
      await q(`DELETE FROM "User" WHERE "id" = $1`, [id]).catch((e) =>
        console.log(`  STILL FAILED @${u.username}: ${e.message}`),
      )
    }
    console.log(`  purged @${u.username ?? '(no-username)'} (${u.id})`)
  }

  // Team purge: teams whose entire roster is gone
  const teams = (await q(`SELECT t."id", t."slug" FROM "Team" t`)).rows
  for (const t of teams) {
    const members = (await q(`SELECT count(*)::int AS n FROM "TeamMember" WHERE "teamId" = $1`, [t.id])).rows[0].n
    if (members === 0) {
      await q(`DELETE FROM "TeamMessage" WHERE "teamId" = $1`, [t.id]).catch(() => {})
      await q(`DELETE FROM "TeamConversationMember" WHERE "teamConversationId" IN (SELECT id FROM "TeamConversation" WHERE "teamId" = $1)`, [t.id]).catch(() => {})
      await q(`DELETE FROM "TeamConversation" WHERE "teamId" = $1`, [t.id]).catch(() => {})
      await q(`DELETE FROM "TeamAudit" WHERE "teamId" = $1`, [t.id]).catch(() => {})
      await q(`DELETE FROM "TeamSession" WHERE "teamId" = $1`, [t.id]).catch(() => {})
      await q(`DELETE FROM "Team" WHERE "id" = $1`, [t.id]).catch(() => {})
      console.log(`  purged empty team ${t.slug ?? t.id}`)
    }
  }

  const sizeAfter = (await q(`SELECT pg_size_pretty(pg_database_size(current_database())) AS s`)).rows[0].s
  console.log('\n── AFTER ──')
  console.log('users:', await tableCount('User'), 'conversations:', await tableCount('Conversation'),
    'messages:', await tableCount('Message'), 'sessions:', await tableCount('Session'),
    'ledger:', await tableCount('AccountLedger'), 'teams:', await tableCount('Team'))
  console.log(`DB size: ${sizeAfter}`)
} catch (e) {
  console.error('PURGE FAILED:', e.message)
  process.exit(1)
} finally {
  await client.end().catch(() => {})
}
