// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — GET /api/owner/vault
// OWNER-ONLY live view of the FILE-FIRST storage vault.
//
// This is the proof surface for the whole architecture: every
// account, mailbox, group and team is a folder of JSONC files
// under data/ — visible here, live, with ciphertext previews.
// Sign a user up in another tab and the folder appears in this
// feed within seconds (the browser polls).
//
//   users/<handle>/{identity,mailbox}.jsonc
//   groups/<conversationId>.jsonc
//   teams/<slug>/{team,members,conversations}.jsonc
//
// Same rules as every other route: requireUser (session +
// same-origin) plus the owner gate. Read-only. Rate limited.
// Ciphertext snippets are exactly that — ciphertext; no plaintext
// content, no key material, no secrets ever leave.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { dataDir, projectRoot } from '@/lib/paths'
import {
  requireUser,
  isOwnerUser,
  HttpError,
  errorResponse,
  checkRate,
  rateKeyFromRequest,
} from '@/lib/auth'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const PREVIEW_BYTES = 72

interface VaultFile {
  name: string
  bytes: number
  modified: string
}

interface VaultEntry {
  id: string
  files: VaultFile[]
  preview: string | null
}

function listDirSafe(dir: string): string[] {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

function filesIn(dir: string): VaultFile[] {
  return listDirSafe(dir)
    .map((name) => {
      const full = join(dir, name)
      try {
        const st = statSync(full)
        if (!st.isFile()) return null
        return {
          name,
          bytes: st.size,
          modified: new Date(st.mtimeMs).toISOString(),
        } satisfies VaultFile
      } catch {
        return null
      }
    })
    .filter((f): f is VaultFile => f !== null)
    .sort((a, b) => a.name.localeCompare(b.name))
}

/** A short, safe slice of a vault file: the first keyed line only.
 *  Ciphertext rows appear as opaque base64 — that is the point. */
function previewOf(filePath: string): string | null {
  try {
    const raw = readFileSync(filePath, 'utf8')
    const line = raw.split('\n').find((l) => l.trim().startsWith('"'))
    if (!line) return raw.slice(0, PREVIEW_BYTES).replace(/\s+/g, ' ')
    return line.slice(0, PREVIEW_BYTES).trim()
  } catch {
    return null
  }
}

export async function GET(req: NextRequest) {
  try {
    const me = await requireUser(req)
    if (!isOwnerUser(me)) throw new HttpError(403, 'VAULT EXPLORER — OWNER ONLY')
    if (!checkRate(`owner-vault:${rateKeyFromRequest(req)}`, 60, 60 * 1000)) {
      throw new HttpError(429, 'TOO MANY REQUESTS')
    }

    const vault = dataDir()
    const usersDir = join(vault, 'users')
    const teamsDir = join(vault, 'teams')
    const groupsDir = join(vault, 'groups')

    // One entry per user folder: the durable proof a signup happened.
    const users: VaultEntry[] = listDirSafe(usersDir)
      .sort()
      .map((handle) => {
        const dir = join(usersDir, handle)
        return {
          id: handle,
          files: filesIn(dir),
          preview: previewOf(join(dir, 'mailbox.jsonc')) ?? previewOf(join(dir, 'identity.jsonc')),
        }
      })

    const teams: VaultEntry[] = listDirSafe(teamsDir)
      .sort()
      .map((slug) => {
        const dir = join(teamsDir, slug)
        return {
          id: slug,
          files: filesIn(dir),
          preview: previewOf(join(dir, 'team.jsonc')),
        }
      })

    // Groups: either a flat file per conversation id or a folder.
    const groups: VaultEntry[] = listDirSafe(groupsDir)
      .sort()
      .map((cid) => {
        const full = join(groupsDir, cid)
        try {
          const st = statSync(full)
          if (st.isDirectory()) {
            const files = filesIn(full)
            return { id: cid, files, preview: previewOf(join(full, files[0]?.name ?? '')) }
          }
          return {
            id: cid.replace(/\.jsonc$/, ''),
            files: [{ name: `${cid}`, bytes: st.size, modified: new Date(st.mtimeMs).toISOString() }],
            preview: previewOf(full),
          }
        } catch {
          return { id: cid, files: [], preview: null }
        }
      })

    const rootFiles = filesIn(vault)
    const countFiles = (entries: VaultEntry[]): number =>
      entries.reduce((acc, e) => acc + e.files.length, 0)
    const sumBytes = (entries: VaultEntry[]): number =>
      entries.reduce((acc, e) => acc + e.files.reduce((a, f) => a + f.bytes, 0), 0)
    const bytesTotal =
      rootFiles.reduce((a, f) => a + f.bytes, 0) + sumBytes(users) + sumBytes(teams) + sumBytes(groups)

    return NextResponse.json(
      {
        vaultRoot: 'data/',
        stats: {
          users: users.length,
          teams: teams.length,
          groups: groups.length,
          files: rootFiles.length + countFiles(users) + countFiles(teams) + countFiles(groups),
          bytes: bytesTotal,
        },
        rootFiles,
        users,
        teams,
        groups,
        generatedAt: new Date().toISOString(),
      },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (err) {
    return errorResponse(err)
  }
}
