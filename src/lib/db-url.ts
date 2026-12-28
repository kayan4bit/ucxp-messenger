/**
 * Connection-string hygiene for pooled PostgreSQL.
 *
 * A transaction-mode pooler (PgBouncer, Supabase's `pooler.supabase.com:6543`,
 * Neon's `-pooler` hosts) hands a client a *different* server connection for
 * every transaction. Prisma prepares statements server-side and names them
 * per connection, so two clients sharing one backend collide:
 *
 *   PostgresError 42P05: prepared statement "s2" already exists
 *
 * Reproduced on 2026-12-28: the second app instance against the same pooler
 * booted "degraded" and every query failed until it was restarted. Prisma only
 * turns prepared statements off when the URL carries `pgbouncer=true`, and
 * `connection_limit` keeps one instance from exhausting the pooler's slots.
 *
 * The rewrite is string-based on purpose: round-tripping through `new URL()`
 * re-encodes the password, and a mangled credential is worse than the bug.
 */

const POOLER_PORT = /:6543(?=[/?]|$)/
const POOLER_HOST = /(^|@|\.)pooler\.supabase\.com(?::\d+)?(?=[/?]|$)/i

export function isPooledPostgresUrl(raw: string): boolean {
  if (!/^postgres(?:ql)?:\/\//i.test(raw)) return false
  const withoutQuery = raw.split(/[?#]/)[0]
  return POOLER_PORT.test(withoutQuery) || POOLER_HOST.test(withoutQuery)
}

function hasParam(raw: string, key: string): boolean {
  const query = raw.split('#')[0].split('?')[1] ?? ''
  return query.split('&').some((pair) => pair.split('=')[0] === key)
}

function withParams(raw: string, params: Record<string, string>): string {
  const [head, ...rest] = raw.split('#')
  const fragment = rest.length ? `#${rest.join('#')}` : ''
  const base = head
  const separator = base.includes('?') ? (base.endsWith('?') || base.endsWith('&') ? '' : '&') : '?'
  const added = Object.entries(params)
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join('&')
  return `${base}${separator}${added}${fragment}`
}

/**
 * Returns `raw` with pooler-safe parameters. Non-pooled URLs (direct 5432,
 * SQLite) are returned untouched, so a self-hosted deployment that talks to
 * Postgres directly keeps its prepared statements and its speed.
 */
export function normalizeDatabaseUrl(raw: string): string {
  if (!isPooledPostgresUrl(raw)) return raw
  const params: Record<string, string> = {}
  if (!hasParam(raw, 'pgbouncer')) params.pgbouncer = 'true'
  if (!hasParam(raw, 'connection_limit')) params.connection_limit = '1'
  if (!hasParam(raw, 'pool_timeout')) params.pool_timeout = '20'
  return Object.keys(params).length === 0 ? raw : withParams(raw, params)
}
