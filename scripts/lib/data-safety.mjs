// ─────────────────────────────────────────────────────────────
// UCXP — LIVE-DATA SAFETY DECISIONS (pure, dependency-free)
//
// Two guards share this module so both are unit-testable without a
// database:
//   1. selectPurgeTargets — the ONLY accounts a purge command may
//      delete. Test-flagged accounts and explicitly named handles,
//      never "everything that is not on a roster" (the 2027-01-01
//      live wipe came from a purge script that did exactly that).
//   2. decidePrebootGuard — whether a production boot may proceed:
//      never on ephemeral SQLite, never on a wiped/empty account
//      table, never after a failed database check, unless the
//      operator opted in with the explicit environment flag.
// ─────────────────────────────────────────────────────────────

/** Owner roster + real human accounts. These are NEVER purge targets. */
export const OWNER_KEEP_HANDLES = Object.freeze([
  'ucxpproject',
  'ucxpofficial',
  'kay',
  'nova',
  'memo',
])

const normHandle = (value) => String(value ?? '').trim().toLowerCase().replace(/^@/, '')

/**
 * Pick purge targets from the live user rows.
 *
 * @param {Array<{username?: string|null, isTest?: boolean}>} users
 * @param {{only?: string[], keep?: string[]}} opts
 * @returns {{targets: any[], kept: any[], protectedRequested: string[], missing: string[]}}
 */
export function selectPurgeTargets(users, opts = {}) {
  const keep = new Set([...OWNER_KEEP_HANDLES, ...(opts.keep ?? [])].map(normHandle).filter(Boolean))
  const only = new Set((opts.only ?? []).map(normHandle).filter(Boolean))
  const protectedRequested = [...only].filter((handle) => keep.has(handle))
  const targets = []
  const kept = []
  const selected = new Set()

  for (const user of users ?? []) {
    const handle = normHandle(user?.username)
    // Rows without a handle cannot sign in and are never silently deleted.
    if (!handle || keep.has(handle)) {
      kept.push(user)
      continue
    }
    if (user?.isTest === true || only.has(handle)) {
      targets.push(user)
      selected.add(handle)
    } else {
      kept.push(user)
    }
  }

  const missing = [...only].filter((handle) => !keep.has(handle) && !selected.has(handle))
  return { targets, kept, protectedRequested, missing }
}

function isSupportedUrl(raw) {
  return typeof raw === 'string' && (/^postgres(?:ql)?:\/\//.test(raw) || /^file:/.test(raw))
}

/** Read the first usable DATABASE_URL / UCXP_PG_URL line from .persistence.conf. */
export function parsePersistenceConf(text) {
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const match = line.match(/^\s*(?:DATABASE_URL|UCXP_PG_URL)\s*=\s*['"]?([^'"\s]+)['"]?\s*$/)
    if (match && isSupportedUrl(match[1])) return match[1]
  }
  return null
}

/**
 * Mirror src/lib/db.ts precedence: conf file first (unless UCXP_LOCAL_DB=1),
 * then UCXP_PG_URL, then DATABASE_URL. Never returns an unsupported URL.
 */
export function resolveDbConfig({ env = {}, confText = '' } = {}) {
  const pick = (url, source) => ({
    url,
    provider: url.startsWith('file:') ? 'sqlite' : 'postgres',
    source,
  })
  if (env.UCXP_LOCAL_DB !== '1') {
    const fromConf = parsePersistenceConf(confText)
    if (fromConf) return pick(fromConf, 'conf')
  }
  const pg = String(env.UCXP_PG_URL ?? '').trim()
  if (isSupportedUrl(pg)) return pick(pg, 'env')
  const raw = String(env.DATABASE_URL ?? '').trim()
  if (isSupportedUrl(raw)) return pick(raw, 'env')
  return { url: null, provider: 'sqlite', source: 'fallback' }
}

/**
 * Fail-closed boot decision.
 *
 * @param {{provider?: string, userCount?: number|null, error?: string|null, env?: Record<string, string|undefined>}} input
 */
export function decidePrebootGuard({ provider, userCount = null, error = null, env = {} }) {
  if (error) {
    return {
      ok: false,
      reason: 'database-unreachable',
      message: `Database check failed (${error}). Refusing to boot with the packaged snapshot.`,
    }
  }
  if (provider !== 'postgres') {
    if (env.UCXP_ALLOW_EPHEMERAL_DB === '1') {
      return {
        ok: true,
        reason: 'ephemeral-allowed',
        message: 'No durable database configured; UCXP_ALLOW_EPHEMERAL_DB=1 allows an ephemeral SQLite boot.',
      }
    }
    return {
      ok: false,
      reason: 'ephemeral-sqlite',
      message:
        'No durable PostgreSQL database is configured. Refusing to boot on ephemeral SQLite — accounts would be lost on the next deploy. Set UCXP_ALLOW_EPHEMERAL_DB=1 only for a deliberate throwaway instance.',
    }
  }
  if (userCount === 0 && env.UCXP_ALLOW_EMPTY_DB !== '1') {
    return {
      ok: false,
      reason: 'empty-database',
      message:
        'The configured PostgreSQL database has 0 accounts. Refusing to serve a wiped database. Set UCXP_ALLOW_EMPTY_DB=1 only for a deliberate fresh install.',
    }
  }
  return {
    ok: true,
    reason: 'ok',
    message: `Database guard passed (${provider}, ${userCount ?? '?'} accounts).`,
  }
}
