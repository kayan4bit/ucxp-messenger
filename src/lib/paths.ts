import 'server-only'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

// ─────────────────────────────────────────────────────────────
// PROJECT PATHS — one resolver for every on-disk location.
//
// The production entrypoint (scripts/serve.mjs) runs the Next STANDALONE
// server whose cwd is `.next/standalone`. Any feature that stored data at
// `join(process.cwd(), ...)` would therefore hide the vault and the
// database inside the build output — where a redeploy wipes them. This
// module walks UP from cwd until the real project root is found (a
// package.json named ucxp-messenger, or prisma/schema.prisma beside it)
// and hands out stable, redeploy-safe paths:
//
//   <root>/db/            SQLite database + machine key (gitignored)
//   <root>/data/          the JSONC vault — per-user and per-team spaces,
//                         git-tracked, E2EE ciphertext-only content
// ─────────────────────────────────────────────────────────────

let cachedRoot: string | null = null

/** `<project>/.next/standalone` — build output, never a home for data.
 *  Next copies package.json and prisma/ into it, so it passes every
 *  "looks like a project" probe while being wiped on the next build. */
function isStandaloneOutput(dir: string): boolean {
  return /(^|[\\/])\.next[\\/]standalone$/.test(dir)
}

function looksLikeRoot(dir: string): boolean {
  if (isStandaloneOutput(dir)) return false
  try {
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name?: string }
    if (pkg.name === 'ucxp-messenger') return true
  } catch {
    /* fall through to schema probe */
  }
  return existsSync(join(dir, 'prisma', 'schema.prisma'))
}

/** The real project root, even when cwd is `.next/standalone`. */
export function projectRoot(): string {
  if (cachedRoot) return cachedRoot
  const explicit = process.env.UCXP_PROJECT_ROOT?.trim()
  if (explicit) {
    cachedRoot = explicit
    return cachedRoot
  }
  let dir = process.cwd()
  for (let i = 0; i < 8; i++) {
    if (looksLikeRoot(dir)) {
      cachedRoot = dir
      return cachedRoot
    }
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  // Nothing found (unusual layout) — cwd is the best remaining guess and
  // matches the historical process.cwd() behaviour.
  cachedRoot = process.cwd()
  return cachedRoot
}

/** Machine-local runtime dir: SQLite file + .machine-key. Never committed. */
export function dbDir(): string {
  return join(projectRoot(), 'db')
}

/** The JSONC vault: per-user + per-team spaces, git-tracked. */
export function dataDir(): string {
  return join(projectRoot(), 'data')
}

/** Default SQLite location, used when DATABASE_URL is absent. */
export function defaultDatabaseUrl(): string {
  return 'file:' + join(dbDir(), 'custom.db')
}
