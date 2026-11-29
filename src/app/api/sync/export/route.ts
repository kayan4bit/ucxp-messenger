import { NextRequest, NextResponse } from 'next/server'
import { readFile, readdir, stat } from 'fs/promises'
import path from 'path'
import { checkRate, errorResponse, HttpError } from '@/lib/auth'
import { db } from '@/lib/db'

// ─────────────────────────────────────────────────────────────
// LIVE ↔ WORKSPACE DB CONNECTOR — export side.
//
// The deployment pipeline copies the WORKSPACE database over the live
// one on every redeploy. Without a connector, any account registered
// on the live site is wiped the next time the workspace is deployed.
//
// This endpoint dumps the COMPLETE live application state — every
// user row (credentials, sealed vaults, avatars), the hash-chained
// AccountLedger, key-transparency chains, sessions (so users stay
// logged in), conversations, ciphertext messages, contacts, media
// metadata, the three JSON durability tiers and capped upload blobs.
//
// scripts/sync-live-db.mjs pulls this into the workspace BEFORE the
// build packages the database, so a redeploy can never erase a live
// account. Merge rules (tombstone-aware, all-users) live there.
//
// Gated by a bearer token (env UCXP_SYNC_TOKEN — REQUIRED, no committed
// default: a public default made the whole export readable to anyone).
// Compare is timing-safe; query-param path removed (tokens must never
// land in access logs). All payload content is already ciphertext /
// scrypt hashes / sealed vaults — the server never holds plaintext to leak.
// ─────────────────────────────────────────────────────────────

import { timingSafeEqual } from 'crypto'
import { resolveSyncToken } from '@/lib/sync-token'

const SYNC_TOKEN = resolveSyncToken()
const UPLOAD_BLOB_CAP = 8 * 1024 * 1024 // per-file cap for exported blobs

/** Timing-safe token compare (equal-length guard first). */
function tokenOk(supplied: string): boolean {
  if (!SYNC_TOKEN || !supplied) return false
  const a = Buffer.from(supplied, 'utf8')
  const b = Buffer.from(SYNC_TOKEN, 'utf8')
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

/** Reads db/<sub>/<file> → { name: rawText } for every .json in a tier. */
async function readTierJson(sub: string): Promise<Record<string, string>> {
  const dir = path.join(process.cwd(), 'db', sub)
  const out: Record<string, string> = {}
  try {
    const files = (await readdir(dir)).filter((f) => f.endsWith('.json'))
    for (const f of files) {
      try {
        out[f] = await readFile(path.join(dir, f), 'utf8')
      } catch {
        /* unreadable file — skip */
      }
    }
  } catch {
    /* no tier dir yet */
  }
  return out
}

/** Upload blobs (db/uploads/*) up to the size cap, base64-encoded. */
async function readUploadBlobs(): Promise<Record<string, string>> {
  const dir = path.join(process.cwd(), 'db', 'uploads')
  const out: Record<string, string> = {}
  try {
    const files = await readdir(dir)
    for (const f of files) {
      try {
        const p = path.join(dir, f)
        const info = await stat(p)
        if (info.size > UPLOAD_BLOB_CAP || info.size === 0) continue
        const buf = await readFile(p)
        out[f] = buf.toString('base64')
      } catch {
        /* skip */
      }
    }
  } catch {
    /* no uploads dir yet */
  }
  return out
}

export async function GET(req: NextRequest) {
  try {
    // Token gate — HEADER ONLY (audit C-1: query params leak into logs).
    // Timing-safe compare; fails closed when UCXP_SYNC_TOKEN is unset.
    const supplied = req.headers.get('x-ucxp-sync-token') ?? ''
    if (!tokenOk(supplied)) {
      throw new HttpError(401, 'SYNC TOKEN REQUIRED')
    }
    if (!checkRate('sync-export', 30, 60 * 1000)) {
      throw new HttpError(429, 'RATE LIMITED')
    }

    const [
      users,
      ledger,
      keyTransparency,
      bans,
      conversations,
      members,
      messages,
      conversationKeys,
      contacts,
      mediaAssets,
      sessions,
      matrixLinks,
    ] = await Promise.all([
      db.user.findMany(),
      db.accountLedger.findMany({ orderBy: { createdAt: 'asc' } }),
      db.keyTransparencyEntry.findMany({ orderBy: [{ userId: 'asc' }, { seq: 'asc' }] }),
      db.banRecord.findMany(),
      db.conversation.findMany(),
      db.conversationMember.findMany(),
      db.message.findMany(),
      db.conversationKey.findMany(),
      db.contact.findMany(),
      db.mediaAsset.findMany(),
      db.session.findMany(),
      db.matrixLink.findMany(),
    ])

    const [tierAccounts, tierMessages, tierGroups, uploads] = await Promise.all([
      readTierJson('accounts'),
      readTierJson('messages'),
      readTierJson('groups'),
      readUploadBlobs(),
    ])

    const payload = {
      version: 2,
      generatedAt: new Date().toISOString(),
      tables: {
        users,
        accountLedger: ledger,
        keyTransparencyEntry: keyTransparency,
        banRecord: bans,
        conversation: conversations,
        conversationMember: members,
        message: messages,
        conversationKey: conversationKeys,
        contact: contacts,
        mediaAsset: mediaAssets,
        session: sessions,
        matrixLink: matrixLinks,
      },
      tiers: {
        accounts: tierAccounts,
        messages: tierMessages,
        groups: tierGroups,
      },
      uploads,
      meta: {
        users: users.length,
        conversations: conversations.length,
        messages: messages.length,
        sessions: sessions.length,
      },
    }

    return NextResponse.json(payload)
  } catch (err) {
    return errorResponse(err)
  }
}
