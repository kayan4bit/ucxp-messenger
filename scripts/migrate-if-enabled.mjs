#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────
// ZERO-TOUCH MIGRATIONS
//
// Hosts that cannot run a pre-deploy hook (Render free, Railway, Fly,
// Docker compose, z.ai Spaces) boot the container and immediately
// serve traffic. Without this step a fresh database answers every data
// route with 503 and the product looks broken on first load.
//
// Opt-in: UCXP_AUTO_MIGRATE=1. It runs `prisma migrate deploy`, which
// applies only the versioned files in prisma/migrations and is
// idempotent — once the database is current it is a no-op. It never
// runs `db push` and never invents schema.
//
// Never blocks boot: a failure is logged with the exact command to run
// by hand, and /api/health keeps reporting `schema: error` so the
// problem is visible instead of hidden behind a platform 502.
// ─────────────────────────────────────────────────────────────
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const log = (...a) => console.log('[migrate]', ...a)

if (process.env.UCXP_AUTO_MIGRATE !== '1') {
  process.exit(0)
}

const migrationsDir = path.join(root, 'prisma', 'migrations')
if (!existsSync(migrationsDir)) {
  log('no prisma/migrations in this image — skipping (apply migrations from your pipeline)')
  process.exit(0)
}

const url = process.env.DIRECT_URL || process.env.DATABASE_URL
if (!url) {
  log('neither DIRECT_URL nor DATABASE_URL is set — skipping')
  process.exit(0)
}

// The Prisma CLI is a production dependency, so it is present wherever the
// full node_modules ships (Render, Railway, Docker). A standalone-only image
// has it pruned; fall back to the bundled entrypoint, then give up loudly.
// Prefer the package entrypoint: node_modules/.bin/prisma is a symlink to it,
// and running that symlink through `node` resolves to a missing path.
const entry = path.join(root, 'node_modules', 'prisma', 'build', 'index.js')
const bin = path.join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'prisma.cmd' : 'prisma')
let command
let args
if (existsSync(entry)) {
  command = process.execPath
  args = [entry, 'migrate', 'deploy']
} else if (existsSync(bin)) {
  command = bin
  args = ['migrate', 'deploy']
} else {
  log('Prisma CLI not in this image — run `npx prisma migrate deploy` from your pipeline')
  process.exit(0)
}
// DIRECT_URL is the unpooled connection: `migrate deploy` takes an advisory
// lock, which a transaction pooler on 6543 does not support.
log('applying versioned migrations…')
const res = spawnSync(process.execPath, args, {
  cwd: root,
  env: { ...process.env, DATABASE_URL: url },
  stdio: 'inherit',
  timeout: 180_000,
})
if (res.status === 0) {
  log('migrations up to date')
} else {
  log(`migrate deploy failed (exit ${res.status ?? 'timeout'}) — run \`npx prisma migrate deploy\` manually`)
}
process.exit(0)
