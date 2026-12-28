import 'server-only'
// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — ENTITY-STORE (the JSONC vault, file-first)
//
// THE CANONICAL DURABLE COPY OF EVERYTHING LIVES HERE, ON DISK, AS
// HUMAN-READABLE JSONC FILES THAT ARE MIRRORED TO GIT — so every
// account, mailbox, group and team survives redeploys by construction.
// Every new user gets their own folder at sign-up; every team gets
// its own separate folder at team creation; the two universes never
// touch (teams are a separate identity space by design).
//
//   data/users/<handle>/identity.jsonc   — the user's account row (v4)
//   data/users/<handle>/mailbox.jsonc    — their contacts + every DIRECT
//                                          conversation + last 500
//                                          ciphertext-only messages each
//   data/groups/<convId>.jsonc           — group conversations
//   data/teams/<slug>/team.jsonc         — the team row (v1)
//   data/teams/<slug>/members.jsonc      — members, roles, credentials
//   data/teams/<slug>/conversations.jsonc— channels + members + last 500
//                                          messages (bodies sealed at rest)
//   data/index.jsonc                     — handle → id registry
//
// E2EE INVARIANT: message content is NEVER plaintext in these files.
// Consumer DMs are client-side AES-256-GCM ciphertext (X3DH + ratchet);
// vault blobs are password-sealed client-side; team bodies are sealed
// server-side with the deployment key ('sealed-v1' rows).
//
// FORMAT: JSONC (JSON + comment headers). Writes are atomic
// (`<path>.tmp` then rename) and NEVER throw into API responses —
// failures are logged with the [ENTITY-STORE] prefix and swallowed.
// Digests are SHA-256 over the canonical JSON (sorted keys) of every
// field except `digest`, so tampering is provable on hydration.
// Hydration is CREATE-ONLY: live DB rows are never overwritten from
// files (files only rebuild what is missing after a DB loss).
// ─────────────────────────────────────────────────────────────
import { createHash } from 'crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { db } from '@/lib/db'
import { openAtRest } from '@/lib/at-rest'
import { diskMirrorEnabled } from '@/lib/storage-mode'
import { dataDir, projectRoot } from '@/lib/paths'

const ROOT = dataDir()
const USERS_DIR = join(ROOT, 'users')
const GROUPS_DIR = join(ROOT, 'groups')
const TEAMS_DIR = join(ROOT, 'teams')
const INDEX_PATH = join(ROOT, 'index.jsonc')

// Pre-file-first mirrors (PostgreSQL era, sealed with the machine key).
// Hydration still reads them so old snapshots keep restoring; new writes
// go exclusively to the JSONC layout above.
const LEGACY_ACCOUNTS_DIR = join(projectRoot(), 'db', 'accounts')
const LEGACY_MAILBOX_DIR = join(projectRoot(), 'db', 'messages')
const LEGACY_GROUPS_DIR = join(projectRoot(), 'db', 'groups')

function ensureDirs(): void {
  if (!diskMirrorEnabled()) return
  for (const dir of [ROOT, USERS_DIR, GROUPS_DIR, TEAMS_DIR]) {
    try {
      mkdirSync(dir, { recursive: true })
    } catch (err) {
      console.error('[ENTITY-STORE] mkdir failed:', dir, err)
    }
  }
}
ensureDirs()

// ── JSONC — comments + JSON, string-aware, tamper-evident ─────

/**
 * Strip JSONC syntax WITHOUT corrupting string contents. Base64
 * ciphertext routinely contains `//`, so comment stripping MUST be
 * aware of string context; the same pass drops trailing commas.
 */
function stripJsonc(src: string): string {
  const out: string[] = []
  const n = src.length
  let i = 0
  let inStr = false
  while (i < n) {
    const c = src[i]
    if (inStr) {
      out.push(c)
      if (c === '\\') {
        if (i + 1 < n) {
          out.push(src[i + 1])
          i += 2
          continue
        }
        i++
        continue
      }
      if (c === '"') inStr = false
      i++
      continue
    }
    if (c === '"') {
      inStr = true
      out.push(c)
      i++
      continue
    }
    if (c === '/' && i + 1 < n && src[i + 1] === '/') {
      while (i < n && src[i] !== '\n') i++
      continue
    }
    if (c === '/' && i + 1 < n && src[i + 1] === '*') {
      i += 2
      while (i + 1 < n && !(src[i] === '*' && src[i + 1] === '/')) i++
      i += 2
      continue
    }
    if (c === ',') {
      let j = i + 1
      while (j < n && /\s/.test(src[j])) j++
      if (j < n && (src[j] === '}' || src[j] === ']')) {
        i++
        continue
      }
    }
    out.push(c)
    i++
  }
  return out.join('')
}

/** Parse a JSONC vault file (comments + trailing commas tolerated). */
function parseJsonc(raw: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(stripJsonc(raw.replace(/^\uFEFF/, ''))) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    return parsed as Record<string, unknown>
  } catch {
    return null
  }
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

function vaultHeader(relName: string, format: number): string {
  return [
    '// ── UCXP MESSENGER VAULT ───────────────────────────────────────',
    `// ${relName} · format v${format} · written ${new Date().toISOString()}`,
    '// MESSAGE CONTENT IS NEVER PLAINTEXT HERE: bodies are client-side',
    '// E2EE ciphertext (or sealed blobs). Safe to mirror to git.',
    '// The digest detects tampering; hydration is create-only.',
    '// ───────────────────────────────────────────────────────────────',
  ].join('\n')
}

/** Write one vault entity as JSONC with digest verification. Never throws. */
function writeJsonc(
  filePath: string,
  relName: string,
  format: number,
  body: Record<string, unknown>,
): void {
  try {
    mkdirSync(join(filePath, '..'), { recursive: true })
  } catch {
    /* ensureDirs already made the tier dirs; per-file dirs for user spaces */
  }
  const digest = createHash('sha256').update(canonicalJson(body)).digest('hex')
  const file: Record<string, unknown> = { ...orderedClone(body) }
  // digest LAST so plain JSON.stringify of the parsed body preserves the
  // canonical key order for every other reader in the codebase.
  file.digest = digest
  atomicWriteSync(filePath, `${vaultHeader(relName, format)}\n${JSON.stringify(file, null, 2)}\n`)
}

/** Read + digest-verify one vault entity. Returns null when tampered/unreadable. */
function readJsonc(filePath: string): Record<string, unknown> | null {
  try {
    const raw = readFileSync(filePath, 'utf8')
    const parsed = parseJsonc(raw)
    if (!parsed) return null
    const digest = typeof parsed.digest === 'string' ? parsed.digest : null
    if (!digest || digestOf(parsed) !== digest) {
      console.warn(`[ENTITY-STORE] digest mismatch — ignoring ${filePath}`)
      return null
    }
    return parsed
  } catch {
    return null
  }
}

/** Legacy (PostgreSQL-era) files: machine-sealed or plain JSON. */
function readLegacyJson(dir: string, file: string): Record<string, unknown> | null {
  try {
    const raw = readFileSync(join(dir, file), 'utf8')
    const body = openAtRest(raw)
    if (!body) return null
    const parsed = parseJsonc(body)
    if (!parsed) return null
    const digest = typeof parsed.digest === 'string' ? parsed.digest : null
    if (!digest || digestOf(parsed) !== digest) {
      console.warn(`[ENTITY-STORE] digest mismatch — skipping legacy ${file}`)
      return null
    }
    return parsed
  } catch {
    return null
  }
}

// ── space naming (folders live under data/) ─────────────────

/** Handles are the folder names; legacy rows without one get _legacy/<id>. */
function userSpaceName(username: string | null | undefined, id: string): string {
  const handle = (username ?? '').toLowerCase()
  if (handle && /^[a-z0-9_]{1,32}$/.test(handle)) return handle
  return join('_legacy', id.replace(/[^a-zA-Z0-9_-]/g, '_'))
}

function teamSpaceName(slug: string): string {
  return slug.toLowerCase().replace(/[^a-z0-9-]/g, '_')
}

function userSpacePath(username: string | null | undefined, id: string): string {
  return join(USERS_DIR, userSpaceName(username, id))
}

// ── index.jsonc — the human-readable registry ───────────────

function upsertIndex(scope: 'users' | 'teams', key: string, id: string): void {
  if (!diskMirrorEnabled()) return
  try {
    // TAMPER GUARD: a digest-mismatched or unparseable index must NEVER be
    // "healed" by this incremental writer — the `?? {}` default used to
    // rewrite the WHOLE registry as empty the first time any user row was
    // touched after an external edit, silently destroying the map (the
    // digest check exists precisely so tampering is noticed, not erased).
    // Fail loudly and leave the file alone; the operator decides.
    if (existsSync(INDEX_PATH) && readJsonc(INDEX_PATH) === null) {
      console.error('[ENTITY-STORE] index.jsonc unreadable (digest mismatch?) — refusing to rewrite it from an empty registry')
      return
    }
    const current = (readJsonc(INDEX_PATH) ?? {}) as Record<string, unknown>
    const users = (current.users as Record<string, string> | undefined) ?? {}
    const teams = (current.teams as Record<string, string> | undefined) ?? {}
    if (scope === 'users') users[key] = id
    else teams[key] = id
    writeJsonc(INDEX_PATH, 'index.jsonc', 1, {
      version: 1,
      kind: 'index',
      users,
      teams,
    })
  } catch (err) {
    console.error('[ENTITY-STORE] index update failed:', err)
  }
}

function removeFromIndex(scope: 'users' | 'teams', key: string): void {
  if (!diskMirrorEnabled()) return
  try {
    // Same tamper guard as upsertIndex: never rewrite a broken-but-present
    // index from an empty base — removal of one key must not wipe the rest.
    if (existsSync(INDEX_PATH) && readJsonc(INDEX_PATH) === null) {
      console.error('[ENTITY-STORE] index.jsonc unreadable (digest mismatch?) — refusing to rewrite it from an empty registry')
      return
    }
    const current = (readJsonc(INDEX_PATH) ?? {}) as Record<string, unknown>
    const users = (current.users as Record<string, string> | undefined) ?? {}
    const teams = (current.teams as Record<string, string> | undefined) ?? {}
    if (scope === 'users') delete users[key]
    else delete teams[key]
    writeJsonc(INDEX_PATH, 'index.jsonc', 1, { version: 1, kind: 'index', users, teams })
  } catch {
    /* best-effort */
  }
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

interface FileTeamMessageRow {
  id: string
  kind: string
  senderId: string
  body: string
  bodyFormat: string
  replyToId: string | null
  ttlSeconds: number | null
  createdAt: string
}

const MESSAGE_SELECT = {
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
} as const

// ── TIER 1: identity files (data/users/<handle>/identity.jsonc, v4) ──

/**
 * Mirrors the FULL user row into the user's own vault folder. This is
 * the "place on the machine" every account gets at sign-up (and it is
 * refreshed at sign-in, profile edits, key rotation, bans, settings).
 */
export async function writeUserFile(userId: string): Promise<void> {
  if (!diskMirrorEnabled()) return
  try {
    const user = await db.user.findUnique({ where: { id: userId } })
    if (!user) return
    const space = userSpaceName(user.username, user.id)
    // ISA-001: the mirror is a PUBLIC profile + ciphertext mirror only.
    // Credentials (passwordHash) and private-key envelopes (vaultBlob,
    // vaultSalt, keyBackupBlob) never leave the database into loose JSONC
    // files — the durability ledger/snapshots (sealed / DB-only) hold the
    // restore material.
    const body: Record<string, unknown> = {
      version: 5,
      kind: 'identity',
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      bio: user.bio,
      accent: user.accent,
      avatar: user.avatar,
      publicIdentityKey: user.publicIdentityKey,
      signingPublicKey: user.signingPublicKey,
      settings: user.settings,
      createdAt: user.createdAt.toISOString(),
      status: user.status,
      bannedReason: user.bannedReason,
    }
    writeJsonc(join(userSpacePath(user.username, user.id), 'identity.jsonc'), `users/${space}/identity.jsonc`, 5, body)
    if (user.username) upsertIndex('users', user.username, user.id)
  } catch (err) {
    console.error('[ENTITY-STORE] writeUserFile failed:', userId, err)
  }
}

/**
 * STRICT variant for sign-up: the identity file is the account's
 * durability anchor — an account created without it cannot survive a
 * vault restore (observed live: a half-written account with a mailbox
 * but no identity.jsonc vanished on the next redeploy). One retry,
 * then a verification read; failures PROPAGATE so the caller can undo
 * the half-created account instead of handing out a doomed login.
 */
export async function writeUserFileStrict(userId: string): Promise<void> {
  if (!diskMirrorEnabled()) return
  const user = await db.user.findUnique({ where: { id: userId } })
  if (!user) throw new Error(`writeUserFileStrict: user ${userId} vanished before its vault write`)
  const space = userSpaceName(user.username, user.id)
  const rel = `users/${space}/identity.jsonc`
  for (let attempt = 1; attempt <= 2; attempt++) {
    await writeUserFile(userId)
    const p = join(userSpacePath(user.username, user.id), 'identity.jsonc')
    if (existsSync(p)) {
      try {
        const written = JSON.parse(stripJsonc(readFileSync(p, 'utf8')))
        if (written && written.id === userId && written.username === user.username) return
      } catch {
        /* fall through to retry */
      }
    }
    console.error(`[ENTITY-STORE] identity mirror attempt ${attempt} failed for ${userId}`)
  }
  throw new Error(`IDENTITY MIRROR FAILED for users/${rel} — account is not durable, refusing sign-up`)
}

/**
 * Sign-up / sign-in hook: guarantees the user's own folder exists on
 * this machine even before any other mutation mirrors it.
 */
export async function ensureUserSpace(userId: string): Promise<void> {
  await writeUserFile(userId)
}

// ── TIER 2: mailbox files (data/users/<handle>/mailbox.jsonc, v2) ──

/**
 * Mirrors one user's own mailbox: their saved contacts plus every DIRECT
 * conversation containing them (ciphertext-only message rows, last 500
 * per conversation). Called on contact/message mutations.
 */
export async function writeMailboxFile(userId: string): Promise<void> {
  if (!diskMirrorEnabled()) return
  try {
    const [user, contacts, directConvs] = await Promise.all([
      db.user.findUnique({ where: { id: userId }, select: { username: true } }),
      db.contact.findMany({ where: { ownerId: userId }, orderBy: { createdAt: 'asc' } }),
      db.conversation.findMany({
        where: { type: 'DIRECT', members: { some: { userId } } },
        include: { members: { select: { userId: true } } },
        orderBy: { createdAt: 'asc' },
      }),
    ])
    if (!user) return

    const conversations = await Promise.all(
      directConvs.map(async (conv) => {
        const peerId = conv.members.find((m) => m.userId !== userId)?.userId ?? null
        const rows = await db.message.findMany({
          // The vault is git-tracked: an expired self-destruct must not be
          // mirrored there, or its ciphertext outlives the message it was.
          where: {
            conversationId: conv.id,
            OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 500,
          select: MESSAGE_SELECT,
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

    const space = userSpaceName(user.username, userId)
    const body: Record<string, unknown> = {
      version: 2,
      kind: 'mailbox',
      userId,
      username: user.username,
      contacts: contacts.map((c) => ({
        targetUserId: c.targetUserId,
        nickname: c.nickname,
        createdAt: c.createdAt.toISOString(),
      })),
      conversations,
    }
    writeJsonc(join(userSpacePath(user.username, userId), 'mailbox.jsonc'), `users/${space}/mailbox.jsonc`, 2, body)
  } catch (err) {
    console.error('[ENTITY-STORE] writeMailboxFile failed:', userId, err)
  }
}

// ── TIER 3: group files (data/groups/<convId>.jsonc, v2) ─────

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
        where: {
          conversationId,
          OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 500,
        select: MESSAGE_SELECT,
      }),
    ])
    rows.reverse()

    const keyVersion = keys.reduce((max, k) => Math.max(max, k.keyVersion), 0)

    const body: Record<string, unknown> = {
      version: 2,
      kind: 'group',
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
    writeJsonc(join(GROUPS_DIR, `${conv.id.replace(/[^a-zA-Z0-9_-]/g, '_')}.jsonc`), `groups/${conv.id}.jsonc`, 2, body)
  } catch (err) {
    console.error('[ENTITY-STORE] writeGroupFile failed:', conversationId, err)
  }
}

// ── TIER 4: team files (data/teams/<slug>/, v1) ──────────────
// Teams are a SEPARATE identity universe: their own folder, their own
// files, never joined to consumer rows.

/** The team row + manager-controlled settings. */
export async function writeTeamFile(teamId: string): Promise<void> {
  if (!diskMirrorEnabled()) return
  try {
    const team = await db.team.findUnique({ where: { id: teamId } })
    if (!team) return
    const space = teamSpaceName(team.slug)
    const body: Record<string, unknown> = {
      version: 1,
      kind: 'team',
      teamId: team.id,
      slug: team.slug,
      name: team.name,
      status: team.status,
      messageRetentionDays: team.messageRetentionDays,
      requireMemberApproval: team.requireMemberApproval,
      allowMemberChannelCreate: team.allowMemberChannelCreate,
      maxMembers: team.maxMembers,
      defaultMessageTtlSeconds: team.defaultMessageTtlSeconds,
      // E2EE state survives a redeploy/restore: the epoch travels with the
      // team row. (TeamKeyWrap rows are DB-only — restores set the rotation
      // flag so the manager re-bootstraps a fresh epoch on next unlock.)
      currentKeyEpoch: team.currentKeyEpoch,
      rotationRequired: team.rotationRequired,
      createdAt: team.createdAt.toISOString(),
    }
    writeJsonc(join(TEAMS_DIR, space, 'team.jsonc'), `teams/${space}/team.jsonc`, 1, body)
    upsertIndex('teams', team.slug, team.id)
  } catch (err) {
    console.error('[ENTITY-STORE] writeTeamFile failed:', teamId, err)
  }
}

/** Members with roles + status + credential hashes (restore-safe). */
export async function writeTeamMembersFile(teamId: string): Promise<void> {
  if (!diskMirrorEnabled()) return
  try {
    const team = await db.team.findUnique({ where: { id: teamId }, select: { slug: true } })
    if (!team) return
    const space = teamSpaceName(team.slug)
    const members = await db.teamMember.findMany({
      where: { teamId },
      orderBy: { createdAt: 'asc' },
    })
    const body: Record<string, unknown> = {
      version: 1,
      kind: 'team-members',
      teamId,
      slug: team.slug,
      members: members.map((m) => ({
        id: m.id,
        username: m.username,
        displayName: m.displayName,
        role: m.role,
        status: m.status,
        // ISA-001: credential hashes stay in the database only.
        mustChangePassword: m.mustChangePassword,
        // E2EE member key material (public key + password-sealed private key):
        // sealed under the member's password, so mirroring it adds no new
        // server-side capability — the same bytes already leave in API DTOs.
        e2eePubKey: m.e2eePubKey,
        e2eePrivWrapped: m.e2eePrivWrapped,
        e2eePrivSalt: m.e2eePrivSalt,
        createdAt: m.createdAt.toISOString(),
        lastLoginAt: m.lastLoginAt ? m.lastLoginAt.toISOString() : null,
        lockedUntil: m.lockedUntil ? m.lockedUntil.toISOString() : null,
      })),
    }
    writeJsonc(join(TEAMS_DIR, space, 'members.jsonc'), `teams/${space}/members.jsonc`, 1, body)
  } catch (err) {
    console.error('[ENTITY-STORE] writeTeamMembersFile failed:', teamId, err)
  }
}

/** Channels + channel members (read state) + last 500 messages each. */
export async function writeTeamConversationsFile(teamId: string): Promise<void> {
  if (!diskMirrorEnabled()) return
  try {
    const team = await db.team.findUnique({ where: { id: teamId }, select: { slug: true } })
    if (!team) return
    const space = teamSpaceName(team.slug)
    const convs = await db.teamConversation.findMany({
      where: { teamId },
      include: { members: { orderBy: { joinedAt: 'asc' } } },
      orderBy: { createdAt: 'asc' },
    })
    const conversations = await Promise.all(
      convs.map(async (conv) => {
        const rows = await db.teamMessage.findMany({
          where: { conversationId: conv.id },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 500,
          select: {
            id: true,
            kind: true,
            senderId: true,
            body: true,
            bodyFormat: true,
            keyEpoch: true,
            replyToId: true,
            ttlSeconds: true,
            createdAt: true,
          },
        })
        rows.reverse()
        const messages: FileTeamMessageRow[] = rows.map((m) => ({
          id: m.id,
          kind: m.kind,
          senderId: m.senderId,
          body: m.body,
          bodyFormat: m.bodyFormat,
          keyEpoch: m.keyEpoch,
          replyToId: m.replyToId,
          ttlSeconds: m.ttlSeconds,
          createdAt: m.createdAt.toISOString(),
        }))
        return {
          id: conv.id,
          name: conv.name,
          topic: conv.topic,
          kindOf: conv.kind,
          archived: conv.archived,
          createdBy: conv.createdBy,
          members: conv.members.map((cm) => ({
            memberId: cm.memberId,
            joinedAt: cm.joinedAt.toISOString(),
            lastReadAt: cm.lastReadAt.toISOString(),
          })),
          messages,
        }
      }),
    )
    const body: Record<string, unknown> = {
      version: 1,
      kind: 'team-conversations',
      teamId,
      slug: team.slug,
      conversations,
    }
    writeJsonc(join(TEAMS_DIR, space, 'conversations.jsonc'), `teams/${space}/conversations.jsonc`, 1, body)
  } catch (err) {
    console.error('[ENTITY-STORE] writeTeamConversationsFile failed:', teamId, err)
  }
}

/** One call after any team mutation: refreshes all three team files. */
export async function syncTeamFiles(teamId: string): Promise<void> {
  if (!diskMirrorEnabled()) return
  await writeTeamFile(teamId)
  await writeTeamMembersFile(teamId)
  await writeTeamConversationsFile(teamId)
}

/** After a message/read/archival mutation inside one team conversation. */
export async function syncTeamConversationFiles(teamConversationId: string): Promise<void> {
  if (!diskMirrorEnabled()) return
  try {
    const conv = await db.teamConversation.findUnique({
      where: { id: teamConversationId },
      select: { teamId: true },
    })
    if (!conv) return
    await writeTeamConversationsFile(conv.teamId)
  } catch (err) {
    console.error('[ENTITY-STORE] syncTeamConversationFiles failed:', teamConversationId, err)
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

// ── purges (test-account deletion / disband) ─────────────────

/** Removes a user's vault folder (identity + mailbox) + index entry.
 *  `username` (when known) makes the primary removal DETERMINISTIC: the
 *  folder name derives from the handle (userSpaceName), so the sweep below
 *  is only a fallback for legacy `_legacy/<id>` folders. On the deployed
 *  host the digest-guarded sweep silently failed while the same code worked
 *  in dev — the direct path removes the guesswork entirely. */
export function purgeUserFiles(userId: string, username?: string | null): void {
  if (!diskMirrorEnabled()) return
  const handle = (username ?? '').toLowerCase()
  // Remote-visible purge receipt: the deployed host's runtime logs are not
  // reachable through any API, and the purge silently misbehaved there
  // (observed live). A tiny machine-local receipt makes the outcome
  // inspectable through /api/internal/persistence-status (booleans + time
  // only — never the handle or any payload).
  const writeReceipt = (removed: boolean, had: boolean, via: string) => {
    try {
      writeFileSync(
        join(projectRoot(), 'db', 'purge-last.json'),
        JSON.stringify({ at: new Date().toISOString(), removed, had, via }),
      )
    } catch {
      /* diagnostics only */
    }
  }
  if (handle && /^[a-z0-9_]{1,32}$/.test(handle)) {
    try {
      const direct = join(USERS_DIR, handle)
      const had = existsSync(direct)
      rmSync(direct, { recursive: true, force: true })
      const removed = !existsSync(direct)
      removeFromIndex('users', handle)
      writeReceipt(removed, had, 'direct')
      console.log(`[ENTITY-STORE] purgeUserFiles removed users/${handle} (id ${userId}) removed=${removed} had=${had}`)
    } catch (err) {
      writeReceipt(false, false, 'direct-error')
      console.error('[ENTITY-STORE] purgeUserFiles direct removal failed:', handle, err)
    }
  } else {
    writeReceipt(false, false, 'no-handle')
  }
  // Folder names derive from the username when present, so sweep the
  // vault for any folder whose identity file carries this id (covers
  // _legacy/<id> folders and any handle-spelling drift).
  try {
    const entries = readdirSync(USERS_DIR, { withFileTypes: true })
    for (const e of entries) {
      if (!e.isDirectory()) continue
      const marker = join(USERS_DIR, e.name, 'identity.jsonc')
      const rec = readJsonc(marker)
      if (rec && rec.id === userId) {
        rmSync(join(USERS_DIR, e.name), { recursive: true, force: true })
        if (/^[a-z0-9_]{1,32}$/.test(e.name)) removeFromIndex('users', e.name)
        console.log(`[ENTITY-STORE] purgeUserFiles swept users/${e.name} (id ${userId})`)
        return
      }
    }
  } catch (err) {
    console.error('[ENTITY-STORE] purgeUserFiles sweep failed:', err)
  }
  // Legacy locations (best-effort).
  for (const p of [
    join(LEGACY_ACCOUNTS_DIR, `${userId.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`),
    join(LEGACY_MAILBOX_DIR, `${userId.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`),
  ]) {
    try {
      rmSync(p, { force: true })
    } catch {
      /* ignore */
    }
  }
}

/** Removes a group's vault file (ignores missing). */
export function purgeGroupFile(conversationId: string): void {
  if (!diskMirrorEnabled()) return
  try {
    rmSync(join(GROUPS_DIR, `${conversationId.replace(/[^a-zA-Z0-9_-]/g, '_')}.jsonc`), { force: true })
  } catch (err) {
    console.error('[ENTITY-STORE] purgeGroupFile failed:', err)
  }
}

/** Removes a team's whole vault folder + index entry. */
export function purgeTeamFiles(teamId: string): void {
  if (!diskMirrorEnabled()) return
  try {
    const entries = readdirSync(TEAMS_DIR, { withFileTypes: true })
    for (const e of entries) {
      if (!e.isDirectory()) continue
      const rec = readJsonc(join(TEAMS_DIR, e.name, 'team.jsonc'))
      if (rec && rec.teamId === teamId) {
        rmSync(join(TEAMS_DIR, e.name), { recursive: true, force: true })
        if (/^[a-z0-9-_]{1,64}$/.test(e.name)) removeFromIndex('teams', e.name)
        return
      }
    }
  } catch (err) {
    console.error('[ENTITY-STORE] purgeTeamFiles failed:', err)
  }
}

// ── HYDRATION — boot-time restore from the vault ─────────────

interface HydrationCounts {
  users: number
  contacts: number
  convs: number
  messages: number
  teams: number
  teamMembers: number
  teamConvs: number
  teamMessages: number
  files: number
}

function safeListDir(dir: string, ext: '.json' | '.jsonc'): string[] {
  try {
    return readdirSync(dir).filter((f) => f.endsWith(ext) && !f.endsWith('.tmp'))
  } catch {
    return []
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

function asBool(v: unknown, fallback: boolean): boolean {
  return typeof v === 'boolean' ? v : fallback
}

function asInt(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.floor(v) : fallback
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
  // window. Verify the target exists — otherwise the reply link is dropped
  // (the schema uses SetNull semantics for retraction anyway).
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

/** Rebuild one TeamMessage row (create-only; callers check existence). */
async function restoreTeamMessage(
  row: Record<string, unknown>,
  conversationId: string,
  teamId: string,
): Promise<boolean> {
  const id = asString(row.id)
  const senderId = asString(row.senderId)
  const body = asString(row.body)
  if (!id || !senderId || !body) return false
  const sender = await db.teamMember.findUnique({ where: { id: senderId }, select: { id: true } })
  if (!sender) return false
  const createdAt = asDate(row.createdAt) ?? new Date()
  const ttlSeconds =
    typeof row.ttlSeconds === 'number' && Number.isFinite(row.ttlSeconds) && row.ttlSeconds > 0
      ? Math.floor(row.ttlSeconds)
      : null
  let replyToId: string | null = asString(row.replyToId)
  if (replyToId) {
    const target = await db.teamMessage.findUnique({ where: { id: replyToId }, select: { id: true } })
    if (!target) replyToId = null
  }
  await db.teamMessage.create({
    data: {
      id,
      teamId,
      conversationId,
      senderId,
      kind: asString(row.kind) ?? 'TEXT',
      body,
      bodyFormat: asString(row.bodyFormat) ?? 'sealed-v1',
      keyEpoch: typeof row.keyEpoch === 'number' && Number.isFinite(row.keyEpoch) && row.keyEpoch > 0
        ? Math.floor(row.keyEpoch)
        : null,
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
 * ConversationMember / Message + the whole Team universe from the JSONC
 * vault (and the legacy sealed mirrors). Idempotent — existing rows are
 * NEVER overwritten (create-only). Safe on every boot; all failures are
 * logged and swallowed.
 */
export async function hydrateFromDisk(): Promise<HydrationCounts> {
  const empty: HydrationCounts = {
    users: 0, contacts: 0, convs: 0, messages: 0,
    teams: 0, teamMembers: 0, teamConvs: 0, teamMessages: 0, files: 0,
  }
  if (!diskMirrorEnabled()) return empty
  const counts = { ...empty }
  if (hydrationFlag.ucxHydrationBooted) return counts
  hydrationFlag.ucxHydrationBooted = true

  try {
    // ── Users: data/users/*/identity.jsonc (v4) + legacy db/accounts (v3) ──
    // TOMBSTONE GUARD: users whose AccountLedger ends in DELETED must never
    // resurrect from a stale tier file — deletion is permanent.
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

    const identityRecords: Array<{ rec: Record<string, unknown>; label: string; legacyDir?: string; legacyFile?: string }> = []
    try {
      for (const entry of readdirSync(USERS_DIR, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue
        const rec = readJsonc(join(USERS_DIR, entry.name, 'identity.jsonc'))
        if (rec && (rec.version === 4 || rec.version === 5)) identityRecords.push({ rec, label: `users/${entry.name}/identity.jsonc` })
      }
    } catch {
      /* no users dir yet */
    }
    for (const file of safeListDir(LEGACY_ACCOUNTS_DIR, '.json')) {
      const rec = readLegacyJson(LEGACY_ACCOUNTS_DIR, file)
      if (rec && rec.version === 3) identityRecords.push({ rec, label: `legacy:${file}`, legacyDir: LEGACY_ACCOUNTS_DIR, legacyFile: file })
    }
    counts.files += identityRecords.length

    for (const { rec, label, legacyDir, legacyFile } of identityRecords) {
      const id = asString(rec.id)
      const passwordHash = asString(rec.passwordHash)
      // ISA-001: v5 mirrors are public-only (no credential fields) — they
      // cannot recreate a login and are skipped intentionally.
      const isPublicMirror = !passwordHash && !!asString(rec.publicIdentityKey) && !!asString(rec.signingPublicKey)
      if (isPublicMirror) continue
      if (!id || !passwordHash || !asString(rec.publicIdentityKey) || !asString(rec.signingPublicKey)) {
        console.warn(`[ENTITY-STORE] invalid identity file — skipping ${label}`)
        continue
      }
      if (latestLedgerKind.get(id) === 'DELETED') {
        console.warn(`[ENTITY-STORE] tombstoned user ${id} has a vault file — purging ${label}`)
        try {
          if (legacyDir && legacyFile) {
            rmSync(join(legacyDir, legacyFile), { force: true })
          } else {
            rmSync(join(USERS_DIR, label.split('/')[1]), { recursive: true, force: true })
          }
        } catch {
          /* best-effort */
        }
        continue
      }
      const username = asString(rec.username)
      try {
        // Collision guard: never steal another user's handle.
        if (username) {
          const clash = await db.user.findUnique({ where: { username } })
          if (clash && clash.id !== id) {
            console.warn(`[ENTITY-STORE] username collision (→ ${clash.id}) — skipping ${label}`)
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
          // vault file here has REVERTED password changes and lifted BANNED
          // status whenever the file was stale. Vault files exist to rebuild
          // MISSING rows after a DB loss — never to rewrite live ones.
          console.warn(`[ENTITY-STORE] user ${id} already in DB — vault file kept as recovery artifact only`)
        } else {
          await db.user.create({ data })
          counts.users++
        }
      } catch (err) {
        console.error('[ENTITY-STORE] user hydration failed:', label, err)
      }
    }

    // ── Mailboxes: data/users/*/mailbox.jsonc (v2) + legacy (v1) ──
    interface MailboxRecord {
      rec: Record<string, unknown>
      label: string
    }
    const mailboxRecords: MailboxRecord[] = []
    try {
      for (const entry of readdirSync(USERS_DIR, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue
        const rec = readJsonc(join(USERS_DIR, entry.name, 'mailbox.jsonc'))
        if (rec && (rec.version === 2 || rec.version === 1)) mailboxRecords.push({ rec, label: `users/${entry.name}/mailbox.jsonc` })
      }
    } catch {
      /* none yet */
    }
    for (const file of safeListDir(LEGACY_MAILBOX_DIR, '.json')) {
      const rec = readLegacyJson(LEGACY_MAILBOX_DIR, file)
      if (rec && rec.version === 1) mailboxRecords.push({ rec, label: `legacy:${file}` })
    }
    counts.files += mailboxRecords.length

    for (const { rec, label } of mailboxRecords) {
      const ownerId = asString(rec.userId)
      if (!ownerId) continue
      try {
        const owner = await db.user.findUnique({ where: { id: ownerId }, select: { id: true } })
        if (!owner) {
          console.warn(`[ENTITY-STORE] mailbox owner missing — skipping ${label}`)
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
        console.error('[ENTITY-STORE] mailbox hydration failed:', label, err)
      }
    }

    // ── Groups: data/groups/*.jsonc (v2) + legacy db/groups (v1) ──
    interface GroupRecord {
      rec: Record<string, unknown>
      label: string
    }
    const groupRecords: GroupRecord[] = []
    for (const file of safeListDir(GROUPS_DIR, '.jsonc')) {
      const rec = readJsonc(join(GROUPS_DIR, file))
      if (rec && (rec.version === 2 || rec.version === 1)) groupRecords.push({ rec, label: `groups/${file}` })
    }
    for (const file of safeListDir(LEGACY_GROUPS_DIR, '.json')) {
      const rec = readLegacyJson(LEGACY_GROUPS_DIR, file)
      if (rec && rec.version === 1) groupRecords.push({ rec, label: `legacy:${file}` })
    }
    counts.files += groupRecords.length

    for (const { rec, label } of groupRecords) {
      const groupId = asString(rec.groupId)
      if (!groupId) continue
      try {
        const name = asString(rec.name)
        const avatar = asString(rec.avatar)
        const isPublic = asBool(rec.isPublic, false)
        const keyEpoch = Math.max(1, asInt(rec.keyEpoch, 1))
        const existing = await db.conversation.findUnique({ where: { id: groupId } })
        const created = !existing
        if (created) {
          await db.conversation.create({
            data: { id: groupId, type: 'GROUP', name, avatar, isPublic, keyEpoch },
          })
          counts.convs++
        }
        // AUDIT C1-F6: EXISTING groups are NO LONGER updated from the mirror
        // file — a stale file must never replay a rename/kick/keyEpoch bump
        // over the live DB. Files only CREATE what is missing.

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
        console.error('[ENTITY-STORE] group hydration failed:', label, err)
      }
    }

    // ── Teams: data/teams/<slug>/ (team + members + conversations) ──
    // Separate identity universe: restored independently, never joined
    // to consumer rows.
    const teamSlugs: string[] = []
    try {
      for (const entry of readdirSync(TEAMS_DIR, { withFileTypes: true })) {
        if (entry.isDirectory()) teamSlugs.push(entry.name)
      }
    } catch {
      /* none yet */
    }

    for (const slug of teamSlugs) {
      const teamRec = readJsonc(join(TEAMS_DIR, slug, 'team.jsonc'))
      if (!teamRec || teamRec.version !== 1) continue
      counts.files++
      const teamId = asString(teamRec.teamId)
      const teamSlug = asString(teamRec.slug) ?? slug
      if (!teamId) continue
      try {
        // Collision guard: slugs are unique across teams.
        const slugClash = await db.team.findUnique({ where: { slug: teamSlug } })
        if (slugClash && slugClash.id !== teamId) {
          console.warn(`[ENTITY-STORE] team slug collision (${slugClash.id}) — skipping ${slug}`)
          continue
        }
        const existingTeam = await db.team.findUnique({ where: { id: teamId }, select: { id: true } })
        if (!existingTeam) {
          const restoredEpoch = asInt(teamRec.currentKeyEpoch, 0)
          await db.team.create({
            data: {
              id: teamId,
              slug: teamSlug,
              name: asString(teamRec.name) ?? teamSlug,
              status: asString(teamRec.status) ?? 'ACTIVE',
              messageRetentionDays: asInt(teamRec.messageRetentionDays, 0),
              requireMemberApproval: asBool(teamRec.requireMemberApproval, true),
              allowMemberChannelCreate: asBool(teamRec.allowMemberChannelCreate, false),
              maxMembers: asInt(teamRec.maxMembers, 50),
              defaultMessageTtlSeconds: asInt(teamRec.defaultMessageTtlSeconds, 0),
              currentKeyEpoch: restoredEpoch,
              // Wraps are DB-only and never travel in the vault: after a
              // restore nobody holds a channel key yet, so force the manager
              // to bootstrap a fresh epoch (fresh wraps) on their next unlock.
              // Keeps E2EE strictly conservative — no silent plaintext
              // downgrade and no unreadable epoch on a restored workspace.
              rotationRequired: restoredEpoch > 0 ? true : asBool(teamRec.rotationRequired, false),
              createdAt: asDate(teamRec.createdAt) ?? new Date(),
            },
          })
          counts.teams++
        }

        // Members (create-only by (teamId, username)).
        const membersRec = readJsonc(join(TEAMS_DIR, slug, 'members.jsonc'))
        if (membersRec && membersRec.version === 1) counts.files++
        const members = Array.isArray(membersRec?.members) ? membersRec.members : []
        const memberIds = new Set<string>()
        for (const m of members) {
          if (!m || typeof m !== 'object') continue
          const row = m as Record<string, unknown>
          const memberId = asString(row.id)
          const username = asString(row.username)
          const passwordHash = asString(row.passwordHash)
          if (!memberId || !username || !passwordHash) continue
          memberIds.add(memberId)
          const clash = await db.teamMember.findUnique({
            where: { teamId_username: { teamId, username } },
            select: { id: true },
          })
          if (clash) continue
          const sealedPriv = asString(row.e2eePrivWrapped)
          await db.teamMember.create({
            data: {
              id: memberId,
              teamId,
              username,
              passwordHash,
              displayName: asString(row.displayName) ?? username,
              role: asString(row.role) ?? 'MEMBER',
              status: asString(row.status) ?? 'INVITED',
              mustChangePassword: asBool(row.mustChangePassword, true),
              // E2EE key material (sealed under the member's own password —
              // the server cannot open it, same bytes it already serves).
              e2eePubKey: asString(row.e2eePubKey),
              e2eePrivWrapped: sealedPriv ?? null,
              e2eePrivSalt: sealedPriv ? (asString(row.e2eePrivSalt) ?? null) : null,
              createdAt: asDate(row.createdAt) ?? new Date(),
              lastLoginAt: asDate(row.lastLoginAt),
              lockedUntil: asDate(row.lockedUntil),
            },
          })
          counts.teamMembers++
        }

        // Channels + channel members + messages (create-only).
        const convsRec = readJsonc(join(TEAMS_DIR, slug, 'conversations.jsonc'))
        if (convsRec && convsRec.version === 1) counts.files++
        const conversations = Array.isArray(convsRec?.conversations) ? convsRec.conversations : []
        for (const c of conversations) {
          if (!c || typeof c !== 'object') continue
          const row = c as Record<string, unknown>
          const convId = asString(row.id)
          if (!convId) continue
          try {
            let conv = await db.teamConversation.findUnique({ where: { id: convId } })
            if (!conv) {
              conv = await db.teamConversation.create({
                data: {
                  id: convId,
                  teamId,
                  name: asString(row.name) ?? 'channel',
                  topic: asString(row.topic),
                  kind: asString(row.kindOf) ?? 'CHANNEL',
                  archived: asBool(row.archived, false),
                  createdBy: asString(row.createdBy) ?? '',
                  createdAt: new Date(),
                },
              })
              counts.teamConvs++
            }
            const convMembers = Array.isArray(row.members) ? row.members : []
            for (const cm of convMembers) {
              if (!cm || typeof cm !== 'object') continue
              const cmRow = cm as Record<string, unknown>
              const memberId = asString(cmRow.memberId)
              if (!memberId || !memberIds.has(memberId)) continue
              const existingCm = await db.teamConversationMember.findUnique({
                where: { conversationId_memberId: { conversationId: conv.id, memberId } },
                select: { id: true },
              })
              if (existingCm) continue
              await db.teamConversationMember.create({
                data: {
                  conversationId: conv.id,
                  memberId,
                  joinedAt: asDate(cmRow.joinedAt) ?? new Date(),
                  lastReadAt: asDate(cmRow.lastReadAt) ?? new Date(),
                },
              })
            }
            const messages = Array.isArray(row.messages) ? row.messages : []
            for (const m of messages) {
              if (!m || typeof m !== 'object') continue
              const mrow = m as Record<string, unknown>
              const mid = asString(mrow.id)
              if (!mid) continue
              const exists = await db.teamMessage.findUnique({ where: { id: mid }, select: { id: true } })
              if (exists) continue
              if (await restoreTeamMessage(mrow, conv.id, teamId)) counts.teamMessages++
            }
          } catch (err) {
            console.error('[ENTITY-STORE] team conversation hydration failed:', convId, err)
          }
        }
      } catch (err) {
        console.error('[ENTITY-STORE] team hydration failed:', slug, err)
      }
    }
  } catch (err) {
    console.error('[ENTITY-STORE] hydration failed:', err)
  }

  console.log(
    `[ENTITY-STORE] hydration users=${counts.users} contacts=${counts.contacts} convs=${counts.convs} messages=${counts.messages} teams=${counts.teams} teamMembers=${counts.teamMembers} teamConvs=${counts.teamConvs} teamMessages=${counts.teamMessages} vaultFiles=${counts.files}`,
  )
  return counts
}
