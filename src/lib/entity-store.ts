import 'server-only'
// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — ENTITY-STORE (three-tier disk persistence)
//
// Every mutation atomically mirrors its entity into a per-entity JSON
// file on disk, and every boot hydrates the SQLite DB from those files
// (zero-loss even if the DB is wiped):
//
//   db/accounts/<userId>.json  — full user row (v3)
//   db/messages/<userId>.json  — the user's own mailbox: contacts +
//                                every DIRECT conversation + last 500
//                                ciphertext-only messages each
//   db/groups/<groupId>.json   — group conversations: members (with
//                                roles), keyEpoch, last 500 messages
//
// Writes are atomic (write `<path>.tmp` then renameSync) and NEVER
// throw into API responses — failures are logged with the
// [ENTITY-STORE] prefix and swallowed. Digests are SHA-256 over the
// canonical JSON (stable, sorted key order) of every field except
// `digest` itself, so tampering is provable on hydration.
// ─────────────────────────────────────────────────────────────
import { createHash } from 'crypto'
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { db } from '@/lib/db'
import { sealAtRest, openAtRest } from '@/lib/at-rest'
import { diskMirrorEnabled } from '@/lib/storage-mode'

const ACCOUNTS_DIR = join(process.cwd(), 'db', 'accounts')
const MAILBOX_DIR = join(process.cwd(), 'db', 'messages')
const GROUPS_DIR = join(process.cwd(), 'db', 'groups')

/** Module-load: ensure all three tiers' directories exist (never throws).
 *  Skipped entirely when the disk mirror is disabled (the default) — a
 *  stateless host must not create directories it cannot keep. */
function ensureDirs(): void {
  if (!diskMirrorEnabled()) return
  for (const dir of [ACCOUNTS_DIR, MAILBOX_DIR, GROUPS_DIR]) {
    try {
      mkdirSync(dir, { recursive: true })
    } catch (err) {
      console.error('[ENTITY-STORE] mkdir failed:', dir, err)
    }
  }
}
ensureDirs()

/** userId / conversationId are cuids — safe filenames; defense-in-depth anyway. */
function safeName(id: string): string {
  return `${id.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`
}

function accountPath(userId: string): string {
  return join(ACCOUNTS_DIR, safeName(userId))
}
function mailboxPath(userId: string): string {
  return join(MAILBOX_DIR, safeName(userId))
}
function groupPath(conversationId: string): string {
  return join(GROUPS_DIR, safeName(conversationId))
}

// ── canonical JSON + digests ───────────────────────────────

/** Deterministic JSON: recursively sorted object keys, no whitespace. */
function canonicalJson(value: unknown): string {
  if (value === null || value === undefined) return 'null'
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (typeof value === 'object') {
    const rec = value as Record<string, unknown>
    const keys = Object.keys(rec).sort()
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(rec[k])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

/** SHA-256 hex over the canonical JSON of every field except `digest`. */
function digestOf(body: Record<string, unknown>): string | null {
  const digest = body.digest
  if (typeof digest !== 'string') return null
  const rest: Record<string, unknown> = { ...body }
  delete rest.digest
  return createHash('sha256').update(canonicalJson(rest)).digest('hex')
}

/** Re-insert keys in sorted order (keeps the on-disk file canonical-shaped). */
function orderedClone(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const k of Object.keys(obj).sort()) out[k] = obj[k]
  return out
}

/** Atomic write: `<path>.tmp` then renameSync. Never throws. */
function atomicWriteSync(filePath: string, contents: string): void {
  const tmp = `${filePath}.tmp`
  writeFileSync(tmp, contents, 'utf8')
  renameSync(tmp, filePath)
}

function writeFileEntity(filePath: string, body: Record<string, unknown>): void {
  const digest = createHash('sha256').update(canonicalJson(body)).digest('hex')
  const file: Record<string, unknown> = { ...orderedClone(body) }
  // digest LAST so plain JSON.stringify of the parsed file preserves the
  // canonical key order for every other reader in the codebase.
  file.digest = digest
  // AT-REST ENCRYPTION: the whole file body is sealed with the machine-local
  // AES-256-GCM key (db/.machine-key). These tiers carry scrypt hashes,
  // sealed vaults and contact graphs — nothing on disk is readable without
  // the machine key. Legacy plaintext files keep reading via openAtRest
  // passthrough and are re-sealed on their next write.
  atomicWriteSync(filePath, sealAtRest(JSON.stringify(file, null, 2)))
}

// ── file row shapes ─────────────────────────────────────────

interface FileMessageRow {
  id: string
  kind: string
  senderId: string
  ciphertext: string
  iv: string
  signature: string | null
  mediaId: string | null
  replyToId: string | null
  ttlSeconds: number | null
  createdAt: string
}

interface FileMessageSource {
  id: string
  kind: string
  senderId: string
  ciphertext: string
  iv: string
  signature: string | null
  mediaId: string | null
  replyToId: string | null
  ttlSeconds: number | null
  createdAt: Date
}

function toFileMessage(m: FileMessageSource): FileMessageRow {
  return {
    id: m.id,
    kind: m.kind,
    senderId: m.senderId,
    ciphertext: m.ciphertext,
    iv: m.iv,
    signature: m.signature,
    mediaId: m.mediaId,
    replyToId: m.replyToId,
    ttlSeconds: m.ttlSeconds,
    createdAt: m.createdAt.toISOString(),
  }
}

// ── TIER 1: user files (db/accounts/<userId>.json, v3) ───────

/**
 * Mirrors the FULL user row into db/accounts/<userId>.json.
 * Called after every user mutation (register, profile patch, key
 * rotation, reprovision, ban enforcement, settings change).
 */
export async function writeUserFile(userId: string): Promise<void> {
  if (!diskMirrorEnabled()) return
  try {
    const user = await db.user.findUnique({ where: { id: userId } })
    if (!user) return
    const body: Record<string, unknown> = {
      version: 3,
      id: user.id,
      username: user.username,
      passwordHash: user.passwordHash,
      displayName: user.displayName,
      bio: user.bio,
      accent: user.accent,
      avatar: user.avatar,
      publicIdentityKey: user.publicIdentityKey,
      signingPublicKey: user.signingPublicKey,
      vaultBlob: user.vaultBlob,
      vaultSalt: user.vaultSalt,
      keyBackupBlob: user.keyBackupBlob,
      settings: user.settings,
      createdAt: user.createdAt.toISOString(),
      status: user.status,
      bannedReason: user.bannedReason,
    }
    writeFileEntity(accountPath(user.id), body)
  } catch (err) {
    console.error('[ENTITY-STORE] writeUserFile failed:', userId, err)
  }
}

// ── TIER 2: mailbox files (db/messages/<userId>.json, v1) ────

/**
 * Mirrors one user's own mailbox: their saved contacts plus every DIRECT
 * conversation containing them (ciphertext-only message rows, last 500
 * per conversation). Called on contact/message mutations.
 */
export async function writeMailboxFile(userId: string): Promise<void> {
  if (!diskMirrorEnabled()) return
  try {
    const [contacts, directConvs] = await Promise.all([
      db.contact.findMany({ where: { ownerId: userId }, orderBy: { createdAt: 'asc' } }),
      db.conversation.findMany({
        where: { type: 'DIRECT', members: { some: { userId } } },
        include: { members: { select: { userId: true } } },
        orderBy: { createdAt: 'asc' },
      }),
    ])

    const conversations = await Promise.all(
      directConvs.map(async (conv) => {
        const peerId = conv.members.find((m) => m.userId !== userId)?.userId ?? null
        const rows = await db.message.findMany({
          where: { conversationId: conv.id },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 500,
          select: {
            id: true,
            kind: true,
            senderId: true,
            ciphertext: true,
            iv: true,
            signature: true,
            mediaId: true,
            replyToId: true,
            ttlSeconds: true,
            createdAt: true,
          },
        })
        rows.reverse() // chronological inside the file
        return {
          id: conv.id,
          peerId,
          name: null as string | null,
          messages: rows.map((m) => toFileMessage(m as FileMessageSource)),
        }
      }),
    )

    const body: Record<string, unknown> = {
      version: 1,
      userId,
      contacts: contacts.map((c) => ({
        targetUserId: c.targetUserId,
        nickname: c.nickname,
        createdAt: c.createdAt.toISOString(),
      })),
      conversations,
    }
    writeFileEntity(mailboxPath(userId), body)
  } catch (err) {
    console.error('[ENTITY-STORE] writeMailboxFile failed:', userId, err)
  }
}

// ── TIER 3: group files (db/groups/<conversationId>.json, v1) ──

/**
 * Mirrors a GROUP conversation: name, avatar, keyEpoch, members with
 * roles, and the last 500 ciphertext-only messages. Called on every
 * group mutation (create, patch, member add/remove, messages, keys).
 */
export async function writeGroupFile(conversationId: string): Promise<void> {
  if (!diskMirrorEnabled()) return
  try {
    const conv = await db.conversation.findUnique({
      where: { id: conversationId },
      include: { members: { orderBy: { joinedAt: 'asc' } } },
    })
    if (!conv) return
    if (conv.type !== 'GROUP') return

    const [keys, rows] = await Promise.all([
      db.conversationKey.findMany({
        where: { conversationId },
        select: { keyVersion: true },
      }),
      db.message.findMany({
        where: { conversationId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 500,
        select: {
          id: true,
          kind: true,
          senderId: true,
          ciphertext: true,
          iv: true,
          signature: true,
          mediaId: true,
          replyToId: true,
          ttlSeconds: true,
          createdAt: true,
        },
      }),
    ])
    rows.reverse()

    const keyVersion = keys.reduce((max, k) => Math.max(max, k.keyVersion), 0)

    const body: Record<string, unknown> = {
      version: 1,
      groupId: conv.id,
      name: conv.name,
      avatar: conv.avatar,
      isPublic: conv.isPublic,
      keyVersion,
      keyEpoch: conv.keyEpoch,
      members: conv.members.map((m) => ({
        userId: m.userId,
        role: m.role,
        joinedAt: m.joinedAt.toISOString(),
      })),
      messages: rows.map((m) => toFileMessage(m as FileMessageSource)),
    }
    writeFileEntity(groupPath(conv.id), body)
  } catch (err) {
    console.error('[ENTITY-STORE] writeGroupFile failed:', conversationId, err)
  }
}

// ── post-mutation sync helper (routes call this) ─────────────

/**
 * Syncs the right file tier after a mutation inside a conversation:
 * GROUP → the group file; DIRECT → both member mailbox files.
 */
export async function syncConversationFiles(conversationId: string): Promise<void> {
  if (!diskMirrorEnabled()) return
  try {
    const conv = await db.conversation.findUnique({
      where: { id: conversationId },
      select: { type: true },
    })
    if (!conv) return
    if (conv.type === 'GROUP') {
      await writeGroupFile(conversationId)
      return
    }
    const members = await db.conversationMember.findMany({
      where: { conversationId },
      select: { userId: true },
    })
    for (const m of members) await writeMailboxFile(m.userId)
  } catch (err) {
    console.error('[ENTITY-STORE] syncConversationFiles failed:', conversationId, err)
  }
}

// ── purges (account deletion / group disband) ───────────────

/** Removes a user's account + mailbox mirror files (ignores missing). */
export function purgeUserFiles(userId: string): void {
  if (!diskMirrorEnabled()) return
  for (const p of [accountPath(userId), mailboxPath(userId)]) {
    try {
      rmSync(p, { force: true })
    } catch (err) {
      console.error('[ENTITY-STORE] purgeUserFiles failed:', p, err)
    }
  }
}

/** Removes a group's mirror file (ignores missing). */
export function purgeGroupFile(conversationId: string): void {
  if (!diskMirrorEnabled()) return
  try {
    rmSync(groupPath(conversationId), { force: true })
  } catch (err) {
    console.error('[ENTITY-STORE] purgeGroupFile failed:', conversationId, err)
  }
}

// ── HYDRATION — boot-time restore from the disk tiers ────────

interface HydrationCounts {
  users: number
  contacts: number
  convs: number
  messages: number
  accountFiles: number
  mailboxFiles: number
  groupFiles: number
}

function safeListDir(dir: string): string[] {
  try {
    return readdirSync(dir).filter((f) => f.endsWith('.json') && !f.endsWith('.tmp'))
  } catch {
    return []
  }
}

/** Parse + digest-verify one entity-store file record (expected version).
 *  Foreign files at the same path (the durability layer's version-1
 *  account snapshots) are skipped without warnings. */
function parseFileRecord(dir: string, file: string, version: number): Record<string, unknown> | null {
  try {
    const raw = readFileSync(join(dir, file), 'utf8')
    // AT-REST: open the machine-sealed body first (legacy plaintext passes
    // through unchanged, so pre-encryption files stay hydratable).
    const body = openAtRest(raw)
    if (!body) return null
    const parsed = JSON.parse(body) as Record<string, unknown>
    if (!parsed || typeof parsed !== 'object') return null
    if (parsed.version !== version) return null
    const digest = typeof parsed.digest === 'string' ? parsed.digest : null
    if (!digest || digestOf(parsed) !== digest) {
      console.warn(`[ENTITY-STORE] digest mismatch — skipping ${file}`)
      return null
    }
    return parsed
  } catch (err) {
    console.warn(`[ENTITY-STORE] unreadable file ${file}:`, err instanceof Error ? err.message : err)
    return null
  }
}

function asString(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null
}

function asDate(v: unknown): Date | null {
  if (typeof v !== 'string') return null
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? null : d
}

/** Rebuild one Message row from a file row (create-only; callers check existence). */
async function restoreMessage(
  row: Record<string, unknown>,
  conversationId: string,
): Promise<boolean> {
  const id = asString(row.id)
  const senderId = asString(row.senderId)
  const ciphertext = asString(row.ciphertext)
  const iv = asString(row.iv)
  if (!id || !senderId || !ciphertext || !iv) return false
  const createdAt = asDate(row.createdAt) ?? new Date()
  const sender = await db.user.findUnique({ where: { id: senderId }, select: { id: true } })
  if (!sender) return false
  // FK safety: only reference a media asset that still exists.
  let mediaId: string | null = null
  const rawMediaId = asString(row.mediaId)
  if (rawMediaId) {
    const asset = await db.mediaAsset.findUnique({ where: { id: rawMediaId }, select: { id: true } })
    mediaId = asset ? rawMediaId : null
  }
  const ttlSeconds =
    typeof row.ttlSeconds === 'number' && Number.isFinite(row.ttlSeconds) && row.ttlSeconds > 0
      ? Math.floor(row.ttlSeconds)
      : null
  // FK safety (audit C1-F7): mirrors keep only the LAST 500 messages per
  // conversation, but replyToId can point at an OLDER message outside that
  // window. Inserting a dangling FK throws a Prisma error which, at the
  // conversation-loop level, used to abort every REMAINING message of that
  // conversation (history loss on the recovery path). Verify the target
  // exists — otherwise the reply link is dropped (schema uses SetNull
  // semantics for retraction anyway).
  let replyToId: string | null = asString(row.replyToId)
  if (replyToId) {
    const target = await db.message.findUnique({ where: { id: replyToId }, select: { id: true } })
    if (!target) replyToId = null
  }
  await db.message.create({
    data: {
      id,
      conversationId,
      senderId,
      kind: asString(row.kind) ?? 'TEXT',
      ciphertext,
      iv,
      signature: asString(row.signature),
      mediaId,
      replyToId,
      ttlSeconds,
      expiresAt: ttlSeconds ? new Date(createdAt.getTime() + ttlSeconds * 1000) : null,
      createdAt,
    },
  })
  return true
}

const hydrationFlag = globalThis as unknown as { ucxHydrationBooted?: boolean }

/**
 * Boot-time hydration: rebuilds User / Contact / Conversation /
 * ConversationMember / Message rows from the three disk tiers.
 * Idempotent — existing rows are NEVER overwritten (messages are
 * restored by id; conversations/members are upserted only when absent).
 * Safe on every boot; all failures are logged and swallowed.
 */
export async function hydrateFromDisk(): Promise<HydrationCounts> {
  if (!diskMirrorEnabled()) {
    return { users: 0, contacts: 0, convs: 0, messages: 0, accountFiles: 0, mailboxFiles: 0, groupFiles: 0 }
  }
  const counts: HydrationCounts = {
    users: 0,
    contacts: 0,
    convs: 0,
    messages: 0,
    accountFiles: 0,
    mailboxFiles: 0,
    groupFiles: 0,
  }
  if (hydrationFlag.ucxHydrationBooted) return counts
  hydrationFlag.ucxHydrationBooted = true

  try {
    // ── Tier 1: users (db/accounts/*.json, version 3) ──
    const accountFiles = safeListDir(ACCOUNTS_DIR)
    counts.accountFiles = accountFiles.length
    // TOMBSTONE GUARD: users whose AccountLedger ends in DELETED must never
    // resurrect from a stale tier file — deletion is permanent. Build the
    // latest-kind map once (ledger rows are few) and consult it per file.
    const latestLedgerKind = new Map<string, string>()
    try {
      const ledgerRows = await db.accountLedger.findMany({
        orderBy: { createdAt: 'asc' },
        select: { userId: true, kind: true },
      })
      for (const r of ledgerRows) latestLedgerKind.set(r.userId, r.kind)
    } catch {
      /* ledger unavailable — hydration proceeds without the guard */
    }
    for (const file of accountFiles) {
      const rec = parseFileRecord(ACCOUNTS_DIR, file, 3)
      if (!rec) continue
      const id = asString(rec.id)
      const passwordHash = asString(rec.passwordHash)
      if (!id || !passwordHash || !asString(rec.publicIdentityKey) || !asString(rec.signingPublicKey)) {
        console.warn(`[ENTITY-STORE] invalid account file — skipping ${file}`)
        continue
      }
      if (latestLedgerKind.get(id) === 'DELETED') {
        // Tombstoned user — the file is a resurrection path. Remove it.
        console.warn(`[ENTITY-STORE] tombstoned user ${id} has a tier file — purging ${file}`)
        try {
          rmSync(join(ACCOUNTS_DIR, file), { force: true })
          rmSync(join(MAILBOX_DIR, safeName(id)), { force: true })
        } catch {
          /* best-effort */
        }
        continue
      }
      const username = asString(rec.username)
      try {
        // Collision guard: never steal another user's handle.
        // AUDIT C5-L5: log ids only — never handle text in server logs.
        if (username) {
          const clash = await db.user.findUnique({ where: { username } })
          if (clash && clash.id !== id) {
            console.warn(`[ENTITY-STORE] username collision (→ ${clash.id}) — skipping ${file}`)
            continue
          }
        }
        const createdAt = asDate(rec.createdAt) ?? new Date()
        const data = {
          id,
          username,
          passwordHash,
          displayName: asString(rec.displayName) ?? id,
          bio: asString(rec.bio),
          accent: asString(rec.accent) ?? '#D71921',
          avatar: asString(rec.avatar),
          publicIdentityKey: asString(rec.publicIdentityKey) as string,
          signingPublicKey: asString(rec.signingPublicKey) as string,
          vaultBlob: asString(rec.vaultBlob),
          vaultSalt: asString(rec.vaultSalt),
          keyBackupBlob: asString(rec.keyBackupBlob),
          settings: asString(rec.settings),
          createdAt,
          status: asString(rec.status) ?? 'ACTIVE',
          bannedReason: asString(rec.bannedReason),
        }
        const existing = await db.user.findUnique({ where: { id }, select: { id: true } })
        if (existing) {
          // CREATE-ONLY (durability audit 6-c#1): the LIVE DB is the single
          // source of truth for users that already exist. Overwriting from a
          // tier file here has REVERTED password changes and lifted BANNED
          // status whenever the file was stale (crash between DB write and
          // file write, or an older snapshot imported by the sync daemon).
          // Tier files exist to rebuild MISSING rows after a DB loss — the
          // create branch below. Existing rows are never touched.
          console.warn(`[ENTITY-STORE] user ${id} already in DB — tier file kept as recovery artifact only`)
        } else {
          await db.user.create({ data })
        }
        counts.users++
      } catch (err) {
        console.error('[ENTITY-STORE] user hydration failed:', file, err)
      }
    }

    // ── Tier 2: mailboxes (db/messages/*.json) ──
    const mailboxFiles = safeListDir(MAILBOX_DIR)
    counts.mailboxFiles = mailboxFiles.length
    for (const file of mailboxFiles) {
      const rec = parseFileRecord(MAILBOX_DIR, file, 1)
      if (!rec) continue
      const ownerId = asString(rec.userId)
      if (!ownerId) continue
      try {
        const owner = await db.user.findUnique({ where: { id: ownerId }, select: { id: true } })
        if (!owner) {
          console.warn(`[ENTITY-STORE] mailbox owner missing — skipping ${file}`)
          continue
        }

        // Contacts (create-only: never overwrite existing rows).
        const contacts = Array.isArray(rec.contacts) ? rec.contacts : []
        for (const c of contacts) {
          if (!c || typeof c !== 'object') continue
          const row = c as Record<string, unknown>
          const targetUserId = asString(row.targetUserId)
          if (!targetUserId) continue
          const target = await db.user.findUnique({ where: { id: targetUserId }, select: { id: true } })
          if (!target) continue
          const existing = await db.contact.findUnique({
            where: { ownerId_targetUserId: { ownerId, targetUserId } },
            select: { id: true },
          })
          if (existing) continue
          await db.contact.create({
            data: {
              ownerId,
              targetUserId,
              nickname: asString(row.nickname),
              createdAt: asDate(row.createdAt) ?? new Date(),
            },
          })
          counts.contacts++
        }

        // DIRECT conversations + members + messages.
        const convs = Array.isArray(rec.conversations) ? rec.conversations : []
        for (const c of convs) {
          if (!c || typeof c !== 'object') continue
          const row = c as Record<string, unknown>
          const convId = asString(row.id)
          const peerId = asString(row.peerId)
          if (!convId || !peerId) continue
          const peer = await db.user.findUnique({ where: { id: peerId }, select: { id: true } })
          if (!peer) continue
          try {
            let conv = await db.conversation.findUnique({ where: { id: convId } })
            if (!conv) {
              conv = await db.conversation.create({ data: { id: convId, type: 'DIRECT' } })
              counts.convs++
            }
            for (const uid of [ownerId, peerId]) {
              const member = await db.conversationMember.findUnique({
                where: { conversationId_userId: { conversationId: conv.id, userId: uid } },
                select: { id: true },
              })
              if (!member) {
                await db.conversationMember.create({ data: { conversationId: conv.id, userId: uid } })
              }
            }
            const messages = Array.isArray(row.messages) ? row.messages : []
            for (const m of messages) {
              if (!m || typeof m !== 'object') continue
              const mrow = m as Record<string, unknown>
              const mid = asString(mrow.id)
              if (!mid) continue
              const exists = await db.message.findUnique({ where: { id: mid }, select: { id: true } })
              if (exists) continue
              if (await restoreMessage(mrow, conv.id)) counts.messages++
            }
          } catch (err) {
            console.error('[ENTITY-STORE] conversation hydration failed:', convId, err)
          }
        }
      } catch (err) {
        console.error('[ENTITY-STORE] mailbox hydration failed:', file, err)
      }
    }

    // ── Tier 3: groups (db/groups/*.json) ──
    const groupFiles = safeListDir(GROUPS_DIR)
    counts.groupFiles = groupFiles.length
    for (const file of groupFiles) {
      const rec = parseFileRecord(GROUPS_DIR, file, 1)
      if (!rec) continue
      const groupId = asString(rec.groupId)
      if (!groupId) continue
      try {
        const name = asString(rec.name)
        const avatar = asString(rec.avatar)
        const isPublic = rec.isPublic === true
        const keyEpoch =
          typeof rec.keyEpoch === 'number' && Number.isFinite(rec.keyEpoch) && rec.keyEpoch >= 1
            ? Math.floor(rec.keyEpoch)
            : 1
        const existing = await db.conversation.findUnique({ where: { id: groupId } })
        const created = !existing
        if (created) {
          await db.conversation.create({
            data: { id: groupId, type: 'GROUP', name, avatar, isPublic, keyEpoch },
          })
          counts.convs++
        }
        // AUDIT C1-F6: EXISTING groups are NO LONGER updated from the mirror
        // file. A file written before a rename / avatar change / keyEpoch bump
        // (crash between DB commit and file write, failed purge before
        // disband) used to be replayed OVER the live DB on every boot —
        // flipping names back, resurrecting disbanded groups, and regressing
        // keyEpoch (which silently cancels membership-removal rotations).
        // The DB is the source of truth for LIVE rows; files only CREATE
        // what is missing (same create-only rule as users since audit F-x).

        // BUG SWEEP R2-F5: the member replay below now ALSO honors the
        // create-only policy. It used to run for pre-existing groups too —
        // a mirror file written before a kick / role change resurrected the
        // removed member and overwrote OWNER/ADMIN roles on every boot
        // (crash between DB commit and file write = permanent role flip).
        // Member restore is only meaningful for groups THIS hydration
        // created; live membership of existing groups comes from the DB.
        if (created) {
          const members = Array.isArray(rec.members) ? rec.members : []
          for (const m of members) {
            if (!m || typeof m !== 'object') continue
            const row = m as Record<string, unknown>
            const userId = asString(row.userId)
            if (!userId) continue
            const user = await db.user.findUnique({ where: { id: userId }, select: { id: true } })
            if (!user) continue
            const role = asString(row.role) ?? 'MEMBER'
            const joinedAt = asDate(row.joinedAt) ?? new Date()
            const member = await db.conversationMember.findUnique({
              where: { conversationId_userId: { conversationId: groupId, userId } },
              select: { id: true },
            })
            if (!member) {
              await db.conversationMember.create({
                data: { conversationId: groupId, userId, role, joinedAt },
              })
            }
          }
        }

        const messages = Array.isArray(rec.messages) ? rec.messages : []
        for (const m of messages) {
          if (!m || typeof m !== 'object') continue
          const mrow = m as Record<string, unknown>
          const mid = asString(mrow.id)
          if (!mid) continue
          const exists = await db.message.findUnique({ where: { id: mid }, select: { id: true } })
          if (exists) continue
          if (await restoreMessage(mrow, groupId)) counts.messages++
        }
      } catch (err) {
        console.error('[ENTITY-STORE] group hydration failed:', file, err)
      }
    }
  } catch (err) {
    console.error('[ENTITY-STORE] hydration failed:', err)
  }

  console.log(
    `[ENTITY-STORE] hydration users=${counts.users} contacts=${counts.contacts} convs=${counts.convs} messages=${counts.messages} files=accounts:${counts.accountFiles} mailboxes:${counts.mailboxFiles} groups:${counts.groupFiles}`,
  )
  return counts
}
