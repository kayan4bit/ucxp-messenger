#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────
// VENDOR THE POSTGRES DRIVER INTO THE STANDALONE BUNDLE.
//
// The pg-vault-bridge daemon runs as a plain Node script from the
// packaged stage (`scripts/pg-vault-bridge.mjs`), so Next's output
// tracing never sees its `pg` import — nothing in the bundled app
// references the driver. On a deploy host the package root IS the
// filesystem root, so the import would fail to resolve without a
// vendored copy.
//
// This copies `pg` + its runtime dependency tree into
// .next/standalone/node_modules/ so the stage (a copy of the
// standalone dir) can resolve the driver from its own tree.
//
// Idempotent: safe to run after every build. Wired into `npm run
// build` right after stage-prisma-runtime.
// ─────────────────────────────────────────────────────────────

import { cpSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = process.cwd()
const STANDALONE_MODULES = join(ROOT, '.next', 'standalone', 'node_modules')

if (!existsSync(STANDALONE_MODULES)) {
  console.log('[pg-runtime] no standalone node_modules — nothing to do')
  process.exit(0)
}

// pg's runtime deps (pg-types pulls the postgres-* + pg-int8 set;
// postgres-interval pulls xtend — its absence crashed the daemon on
// packaged hosts where no parent node_modules exists to rescue the
// resolve; pg-cloudflare is an optional runtime path, not vendored).
const PACKAGES = [
  'pg',
  'pg-connection-string',
  'pg-pool',
  'pg-protocol',
  'pg-types',
  'pg-int8',
  'pgpass',
  'postgres-array',
  'postgres-bytea',
  'postgres-date',
  'postgres-interval',
  'split2',
  'xtend',
]

let copied = 0
for (const name of PACKAGES) {
  const source = join(ROOT, 'node_modules', name)
  const target = join(STANDALONE_MODULES, name)
  if (!existsSync(source)) {
    console.warn(`[pg-runtime] ${name} missing from workspace node_modules — check the install`)
    continue
  }
  if (existsSync(target)) continue
  mkdirSync(dirnameOf(target), { recursive: true })
  cpSync(source, target, { recursive: true })
  copied++
}

function dirnameOf(p) {
  const idx = p.lastIndexOf('/')
  return idx === -1 ? '.' : p.slice(0, idx)
}

console.log(`[pg-runtime] done — ${copied} package(s) vendored into the standalone bundle`)
