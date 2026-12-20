// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — DB SCHEMA BOOTSTRAP GENERATOR.
//
// Regenerates src/lib/db-bootstrap.ts with the exact 'from-empty' DDL
// that `prisma db push` would apply to the current prisma/schema.prisma.
//
// Why: a fresh deployment host that starts with a missing/empty SQLite
// file gets NO tables — every API call 500s and the durability boot
// reconcile cannot restore accounts. instrumentation.ts detects the
// missing schema and executes the embedded DDL once at boot.
//
// REGENERATE after every schema change:
//   node scripts/gen-db-bootstrap.mjs
// ─────────────────────────────────────────────────────────────
import { execSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'

const sql = execSync(
  'bunx prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script',
  { encoding: 'utf8', cwd: process.cwd() },
)

const cleaned = sql
  .split(';')
  .map((s) => s.trim())
  .filter(Boolean)
  .map((s) =>
    s
      .split('\n')
      .filter((l) => !l.trim().startsWith('--'))
      .join('\n')
      .trim(),
  )
  .filter(Boolean)

const header = `// ─────────────────────────────────────────────────────────────
// DATABASE SCHEMA BOOTSTRAP — embedded DDL (deploy resilience).
//
// A fresh deployment host that starts with a missing/empty SQLite file
// gets NO tables (prisma db push never ran there) — every API call 500s
// and the durability boot reconcile cannot restore accounts. This file
// carries the EXACT 'from-empty' DDL that 'prisma db push' would apply.
// instrumentation.ts executes it once when the User table is missing.
// REGENERATE after every schema change: node scripts/gen-db-bootstrap.mjs
// ─────────────────────────────────────────────────────────────

export const BOOTSTRAP_STATEMENTS: string[] = [
`

const body = cleaned
  .map((s) => '  ' + '`' + s.replace(/`/g, '\\`').replace(/\$\{/g, '\\${') + '`,')
  .join('\n')

const out = header + body + '\n]\n'
writeFileSync('src/lib/db-bootstrap.ts', out)
console.log(`db-bootstrap.ts written — ${cleaned.length} statements`)
