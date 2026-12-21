// ─────────────────────────────────────────────────────────────
// UCXP REMOTE VAULT RELAY — operator-machine receiver.
//
// The live app (z.ai Space) pushes SEALED account snapshots here on
// every registration (and SYNC / DELETED signals). This machine has
// a real database, so the snapshots survive Space rebuilds — and can
// be replayed into Supabase (or any fresh database) from here.
//
// Data flow (owner requirement):
//   live site registers a user
//     → app seals the snapshot with UCXP_AT_REST_KEY (ciphertext only)
//     → POST here with x-ucxp-sync-token
//     → stored in THIS machine's PostgreSQL (relay.snapshots table)
//     → POST /replay { target } pushes every snapshot to the target
//       app's /api/internal/vault-sync → restoreFromSnapshot
//     → accounts exist again in the target database (Supabase).
//
// Storage: sealed ciphertext only. This machine never holds the
// at-rest key, so it can never read password hashes or vault blobs.
// Tombstones (kind=DELETED) DELETE the stored row: a deleted account
// is erased here too (GDPR Art. 17 parity with the app's own purge).
//
// Env:
//   UCXP_REMOTE_VAULT_TOKEN  required — must equal the app's sync token
//   RELAY_DATABASE_URL       default postgresql://postgres@127.0.0.1:5433/ucxp_local
//   UCXP_RELAY_PORT          default 3020
//   RELAY_MAX_BODY           default 1500000 bytes (sealed snapshot)
// ─────────────────────────────────────────────────────────────
import http from 'node:http'
import { timingSafeEqual } from 'node:crypto'
import pg from 'pg'

const PORT = Number(process.env.UCXP_RELAY_PORT || 3020)
const TOKEN = process.env.UCXP_REMOTE_VAULT_TOKEN || process.env.UCXP_SYNC_TOKEN || ''
const MAX_BODY = Number(process.env.RELAY_MAX_BODY || 1_500_000)

if (!TOKEN) {
  console.error('[relay] UCXP_REMOTE_VAULT_TOKEN is required — refusing to start')
  process.exit(1)
}

const pool = new pg.Pool({
  connectionString:
    process.env.RELAY_DATABASE_URL || 'postgresql://postgres@127.0.0.1:5433/ucxp_local',
  max: 4,
})

await pool.query(`
  CREATE TABLE IF NOT EXISTS relay_snapshots (
    user_id    text PRIMARY KEY,
    username   text,
    kind       text NOT NULL,
    sealed     text NOT NULL,
    digest     text,
    updated_at timestamptz NOT NULL DEFAULT now()
  )
`)

function tokenOk(supplied: string): boolean {
  if (!supplied) return false
  const a = Buffer.from(supplied, 'utf8')
  const b = Buffer.from(TOKEN, 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}

type Json = Record<string, unknown>

function readBody(req: http.IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > MAX_BODY) {
        reject(new Error('PAYLOAD TOO LARGE'))
        req.destroy()
        return
      }
      chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

function send(res: http.ServerResponse, status: number, body: Json | string): void {
  const payload = typeof body === 'string' ? body : JSON.stringify(body)
  res.writeHead(status, {
    'content-type': typeof body === 'string' ? 'text/plain' : 'application/json',
  })
  res.end(payload)
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://relay.local')

  if (req.method === 'GET' && url.pathname === '/health') {
    return send(res, 200, { ok: true, service: 'ucxp-remote-vault-relay' })
  }

  // Ingest — the live app pushes one sealed signal.
  if (req.method === 'POST' && url.pathname === '/snapshots') {
    if (!tokenOk(req.headers['x-ucxp-sync-token'] ?? '')) {
      return send(res, 401, { error: 'SYNC TOKEN REQUIRED' })
    }
    try {
      const body = JSON.parse((await readBody(req)).toString('utf8') || '{}') as Json
      const kind = typeof body.kind === 'string' ? body.kind : ''
      if (kind === 'DELETED') {
        const userId = typeof body.userId === 'string' ? body.userId : ''
        if (!userId) return send(res, 400, { error: 'userId REQUIRED FOR TOMBSTONE' })
        await pool.query('DELETE FROM relay_snapshots WHERE user_id = $1', [userId])
        return send(res, 200, { ok: true, purged: userId })
      }
      const sealed = typeof body.sealedSnapshot === 'string' ? body.sealedSnapshot : ''
      const userId = typeof body.userId === 'string' ? body.userId : ''
      const username = typeof body.username === 'string' ? body.username : null
      if (!sealed || !userId) return send(res, 400, { error: 'userId + sealedSnapshot REQUIRED' })
      await pool.query(
        `INSERT INTO relay_snapshots (user_id, username, kind, sealed, updated_at)
         VALUES ($1, $2, $3, $4, now())
         ON CONFLICT (user_id) DO UPDATE
           SET username = EXCLUDED.username,
               kind = EXCLUDED.kind,
               sealed = EXCLUDED.sealed,
               updated_at = now()`,
        [userId, username, kind || 'SYNC', sealed],
      )
      return send(res, 200, { ok: true, stored: userId })
    } catch (err) {
      return send(res, 400, { error: err instanceof Error ? err.message : 'INVALID' })
    }
  }

  // List (metadata only — never returns sealed payloads wholesale to
  // anything without the token; the token IS required here too).
  if (req.method === 'GET' && url.pathname === '/snapshots') {
    if (!tokenOk(req.headers['x-ucxp-sync-token'] ?? '')) {
      return send(res, 401, { error: 'SYNC TOKEN REQUIRED' })
    }
    const { rows } = await pool.query(
      'SELECT user_id, username, kind, updated_at FROM relay_snapshots ORDER BY updated_at DESC LIMIT 500',
    )
    return send(res, 200, { ok: true, count: rows.length, snapshots: rows })
  }

  // Replay — push every stored snapshot into a target app database.
  if (req.method === 'POST' && url.pathname === '/replay') {
    if (!tokenOk(req.headers['x-ucxp-sync-token'] ?? '')) {
      return send(res, 401, { error: 'SYNC TOKEN REQUIRED' })
    }
    let target = ''
    try {
      const body = JSON.parse((await readBody(req)).toString('utf8') || '{}') as Json
      target = typeof body.target === 'string' ? body.target.replace(/\/+$/, '') : ''
    } catch {
      return send(res, 400, { error: 'INVALID BODY' })
    }
    if (!target) return send(res, 400, { error: 'target REQUIRED (app base URL)' })
    const { rows } = await pool.query(
      'SELECT user_id, username, kind, sealed FROM relay_snapshots ORDER BY updated_at ASC',
    )
    const results: Array<{ userId: string; username: string | null; status: number; result: string }> = []
    for (const row of rows) {
      try {
        const upstream = await fetch(`${target}/api/internal/vault-sync`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-ucxp-sync-token': process.env.UCXP_REPLAY_TARGET_TOKEN || TOKEN,
          },
          body: JSON.stringify(
            row.kind === 'DELETED'
              ? { kind: 'DELETED', userId: row.user_id, username: row.username }
              : { kind: row.kind, sealedSnapshot: row.sealed },
          ),
          signal: AbortSignal.timeout(15000),
        })
        const text = await upstream.text()
        results.push({
          userId: row.user_id,
          username: row.username,
          status: upstream.status,
          result: text.slice(0, 200),
        })
      } catch (err) {
        results.push({
          userId: row.user_id,
          username: row.username,
          status: 0,
          result: err instanceof Error ? err.message : 'REPLAY FAILED',
        })
      }
    }
    const restored = results.filter((r) => r.status === 200).length
    return send(res, 200, {
      ok: restored === results.length && results.length > 0,
      total: results.length,
      restored,
      failed: results.filter((r) => r.status !== 200).length,
      results,
    })
  }

  return send(res, 404, { error: 'NOT FOUND' })
})

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[relay] ucxp-remote-vault-relay listening on :${PORT} (sealed ciphertext only)`)
})

// The relay must never die from an unhandled rejection (see AGENTS.md —
// this exact failure class killed the realtime relay once).
process.on('unhandledRejection', (err) => {
  console.error('[relay] unhandled rejection contained:', err)
})
