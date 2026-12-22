#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────
// SELF-CONTAIN THE PRISMA RUNTIME INSIDE THE STANDALONE BUNDLE.
//
// Why this exists: Next's standalone output traces `@prisma/client`
// but the GENERATED client at node_modules/.prisma/client still
// requires the runtime through a BARE specifier
// (`require('@prisma/client/runtime/library.js')`). Node resolves
// that by walking UP the directory tree — which silently succeeds on
// a developer machine (the checkout's node_modules is a parent of
// the standalone dir) and fails on a deploy host where the package
// root IS the filesystem root (/app). The failure surfaces as
// "Cannot find module '@prisma/client/runtime/library.js'" from the
// instrumentation hook, and the platform reports a generic 500
// "problem deploying the code" even though the build was green.
//
// The fix makes the generated client self-contained:
//   1. copy @prisma/client into .prisma/client/node_modules/
//   2. rewrite the bare requires to relative paths
// Result: the bundle depends on NOTHING outside its own directory.
//
// Idempotent: safe to run after every build. Wired into `npm run
// build` right after prune-standalone.
// ─────────────────────────────────────────────────────────────

import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = process.cwd()
const PRISMA_CLIENT = join(ROOT, 'node_modules', '@prisma', 'client')
const GENERATED = join(ROOT, '.next', 'standalone', 'node_modules', '.prisma', 'client')

if (!existsSync(GENERATED)) {
  console.log('[prisma-runtime] no standalone .prisma/client — nothing to do')
  process.exit(0)
}
if (!existsSync(PRISMA_CLIENT)) {
  console.error('[prisma-runtime] node_modules/@prisma/client missing — run prisma generate first')
  process.exit(1)
}

// 1. embed a private copy of @prisma/client next to the generated client
const vendored = join(GENERATED, 'node_modules', '@prisma', 'client')
if (!existsSync(vendored)) {
  mkdirSync(join(GENERATED, 'node_modules', '@prisma'), { recursive: true })
  cpSync(PRISMA_CLIENT, vendored, { recursive: true })
  console.log('[prisma-runtime] vendored @prisma/client into .prisma/client/node_modules')
} else {
  console.log('[prisma-runtime] vendored copy already present')
}

// 2. rewrite bare runtime requires to relative ones (index.js is the
// only server-side entry that loads the runtime; edge/wasm entries are
// never loaded by this app but are patched too when present)
let patched = 0
for (const file of ['index.js', 'edge.js', 'wasm.js', 'default.js']) {
  const p = join(GENERATED, file)
  if (!existsSync(p)) continue
  const src = readFileSync(p, 'utf8')
  const next = src.replaceAll(
    /require\((['"])@prisma\/client\/runtime\//g,
    (m, q) => `require(${q}./node_modules/@prisma/client/runtime/`,
  )
  if (next !== src) {
    writeFileSync(p, next)
    patched++
    console.log(`[prisma-runtime] rewrote bare runtime requires in ${file}`)
  }
}
console.log(`[prisma-runtime] done — ${patched} file(s) patched`)
