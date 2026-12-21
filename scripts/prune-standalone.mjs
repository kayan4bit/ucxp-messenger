#!/usr/bin/env node
// Shrink the standalone bundle that single-port hosts upload.
//
// Next traces the repository into `.next/standalone`, which drags in docs,
// tests and a WASM query engine for every database dialect Prisma supports.
// None of it is reachable at runtime here: this app only speaks PostgreSQL
// through the Node engine. Removing it shrinks the artifact that has to be
// uploaded, extracted and health-checked on every deploy.
//
// Everything removed is either documentation, developer-only, or a database
// engine for a dialect this app never opens. Server code is untouched.

import { existsSync, rmSync, statSync } from 'node:fs'
import { execSync } from 'node:child_process'
import path from 'node:path'

const root = process.cwd()
const standalone = path.join(root, '.next', 'standalone')

if (!existsSync(standalone)) {
  console.log('[prune] no .next/standalone — nothing to prune')
  process.exit(0)
}

const doomed = [
  // repository prose and audit trail
  'docs',
  'agent-ctx',
  'examples',
  'worklog.md',
  'AUDIT_PROGRESS.md',
  'HANDOFF-PROMPT.md',
  'DEPLOY-HP-MICROSERVER.md',
  // developer-only sources: the server runs compiled output, never these
  'tests',
  'mini-services',
  '.zscripts',
  // Prisma engines for dialects this app never connects to
  'node_modules/@prisma/client/runtime/query_engine_bg.sqlite.wasm-base64.mjs',
  'node_modules/@prisma/client/runtime/query_engine_bg.sqlite.wasm-base64.js',
  'node_modules/@prisma/client/runtime/query_engine_bg.mysql.wasm-base64.mjs',
  'node_modules/@prisma/client/runtime/query_engine_bg.mysql.wasm-base64.js',
  'node_modules/@prisma/client/runtime/query_engine_bg.sqlserver.wasm-base64.mjs',
  'node_modules/@prisma/client/runtime/query_engine_bg.sqlserver.wasm-base64.js',
  'node_modules/@prisma/client/runtime/query_engine_bg.cockroachdb.wasm-base64.mjs',
  'node_modules/@prisma/client/runtime/query_engine_bg.cockroachdb.wasm-base64.js',
]

const sizeOf = (p) => {
  try {
    return Number(execSync(`du -sk ${JSON.stringify(p)} | cut -f1`, { encoding: 'utf8' }).trim())
  } catch {
    return 0
  }
}

const before = sizeOf(standalone)
let removed = 0

for (const rel of doomed) {
  const target = path.join(standalone, rel)
  if (!existsSync(target)) continue
  removed += sizeOf(target)
  rmSync(target, { recursive: true, force: true })
}

const after = sizeOf(standalone)
const mb = (kb) => `${(kb / 1024).toFixed(1)} MB`
console.log(`[prune] standalone ${mb(before)} → ${mb(after)} (removed ${mb(removed)})`)

// A pruned bundle must still have a server entry point; failing here beats
// shipping an image that boots into nothing.
if (!statSync(path.join(standalone, 'server.js')).isFile()) {
  console.error('[prune] server.js missing after prune — refusing to continue')
  process.exit(1)
}
