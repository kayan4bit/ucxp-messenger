// ─────────────────────────────────────────────────────────────
// GET /api/download/release — the complete downloadable release.
//
// OWNER-ONLY (username ∈ OWNER_USERNAMES). Builds the package LIVE
// at request time so it always contains the CURRENT state:
//   ucxp-messenger-source.zip   the full git-tracked source tree
//                               (packaged into the stage at deploy)
//   database/custom.db          the live SQLite database (+ wal/shm
//                               sidecars so the snapshot is complete)
//   data/**                     the sealed vault (users, teams,
//                               groups, index) — Postgres mirror seed
//   AGENTS.md                   how to run / extend via AI agents
//   README-RELEASE.md          restore + configure instructions
//   .env.example                every supported env var
//
// SECURITY MODEL (deliberate and honest):
//   · The zip contains credential material BY DESIGN — password
//     hashes (scrypt2) and sealed vault blobs. That is exactly what
//     "everything, the database included" means, so the route is
//     owner-gated, rate-limited, no-store, and audit-logged.
//   · The Postgres connection string NEVER ships — it lives only
//     in the gitignored stage (.persistence.conf), never in the
//     source archive, database or vault files.
//   · Built with the in-repo zero-dependency ZIP writer (STORE).
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { db } from '@/lib/db'
import {
  requireUser,
  isOwnerUser,
  logSecurityEvent,
  errorResponse,
  HttpError,
  checkRate,
} from '@/lib/auth'
import { dbDir, dataDir, projectRoot } from '@/lib/paths'
import { buildZip, type ZipEntryInput } from '@/lib/zip-builder'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const MAX_DB = 64 * 1024 * 1024 // 64 MB guard — the real db is KB-scale today
const MAX_VAULT_FILE = 8 * 1024 * 1024
const MAX_SOURCE_ZIP = 96 * 1024 * 1024

type DirItem = { name: string; isDirectory(): boolean; isFile(): boolean }

function collectDir(root: string, prefix: string, out: ZipEntryInput[], maxFile: number): void {
  let items: DirItem[]
  try {
    items = readdirSync(root, { withFileTypes: true }) as unknown as DirItem[]
  } catch {
    return
  }
  for (const item of items) {
    const abs = join(root, item.name)
    const rel = prefix ? `${prefix}/${item.name}` : item.name
    if (item.isDirectory()) {
      collectDir(abs, rel, out, maxFile)
    } else if (item.isFile()) {
      try {
        const st = statSync(abs)
        if (st.size > maxFile) continue // skip outliers (media blobs live in the db)
        out.push({ name: rel, data: readFileSync(abs) })
      } catch {
        /* unreadable — skip */
      }
    }
  }
}

export async function GET(req: NextRequest) {
  try {
    const me = await requireUser(req)
    if (!isOwnerUser(me)) {
      logSecurityEvent(me.id, 'RELEASE_DOWNLOAD_DENIED', 'non-owner attempted release download')
      throw new HttpError(403, 'OWNER ONLY')
    }
    if (!checkRate('release-download', 6, 10 * 60 * 1000)) {
      throw new HttpError(429, 'RATE LIMITED')
    }

    const entries: ZipEntryInput[] = []

    // ── 1. full source tree (packaged at deploy time) ──
    const root = projectRoot()
    const sourceZipPath = join(root, 'ucxp-source.zip')
    if (existsSync(sourceZipPath)) {
      const src = readFileSync(sourceZipPath)
      if (src.length <= MAX_SOURCE_ZIP) {
        entries.push({ name: 'ucxp-messenger-source.zip', data: src })
      }
    }

    // ── 2. live database (+ wal/shm sidecars → complete snapshot) ──
    try {
      // flush the WAL into the main file so the snapshot is self-contained
      await db.$executeRawUnsafe('PRAGMA wal_checkpoint(TRUNCATE)').catch(() => {})
    } catch {
      /* best-effort — the sidecar files below complete the state anyway */
    }
    for (const name of ['custom.db', 'custom.db-wal', 'custom.db-shm']) {
      const p = join(dbDir(), name)
      if (!existsSync(p)) continue
      const st = statSync(p)
      if (st.size > MAX_DB) continue
      entries.push({ name: `database/${name}`, data: readFileSync(p) })
    }

    // ── 3. sealed vault (the Postgres mirror source of truth) ──
    const vaultEntries: ZipEntryInput[] = []
    collectDir(dataDir(), '', vaultEntries, MAX_VAULT_FILE)
    for (const e of vaultEntries) entries.push({ name: `vault/${e.name}`, data: e.data })

    // ── 4. agent + restore documentation ──
    const docs = [
      'AGENTS.md', 'README-RELEASE.md', '.env.example', 'SECURITY.md',
      'docs/TEAMS-E2EE.md', 'docs/MULTI-DEVICE-KEYS.md', 'docs/METADATA-PROTECTION.md',
      'docs/REPRODUCIBLE-BUILDS.md', 'docs/GITHUB-VAULT-EXPOSURE.md', 'docs/MOBILE-RELEASE.md',
      'docs/audit/INDEPENDENT-SECURITY-AUDIT-2026-12-26.md',
    ]
    for (const doc of docs) {
      const p = join(root, doc)
      if (existsSync(p)) entries.push({ name: doc, data: readFileSync(p) })
    }

    if (entries.length === 0) throw new HttpError(500, 'RELEASE ASSEMBLY FAILED — NO PARTS')

    const zip = buildZip(entries)
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '')
    logSecurityEvent(me.id, 'RELEASE_DOWNLOAD_OK', `entries=${entries.length} bytes=${zip.length}`)

    const res = new NextResponse(zip as unknown as BodyInit, {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="ucxp-messenger-complete-${stamp}.zip"`,
        'Content-Length': String(zip.length),
        'Cache-Control': 'no-store',
      },
    })
    return res
  } catch (err) {
    return errorResponse(err)
  }
}
