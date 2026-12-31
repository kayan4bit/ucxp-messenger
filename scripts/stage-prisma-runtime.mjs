#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────
// MAKE THE PRISMA RUNTIME REACHABLE FROM THE STANDALONE BUNDLE.
//
// Why this exists: Next's standalone output traces the GENERATED
// client at .next/standalone/node_modules/.prisma/client, whose
// index.js requires the runtime through a BARE specifier
// (`require('@prisma/client/runtime/library.js')`). Node resolves
// that by walking UP the directory tree to
// .next/standalone/node_modules/@prisma/client. If Next did not
// trace that package, a deploy host whose package root is `/app`
// fails with "Cannot find module '@prisma/client/runtime/library.js'".
//
// Earlier versions of this script worked around that by vendoring
// @prisma/client INSIDE .prisma/client/node_modules and rewriting
// the require to a relative path. That broke the Cloudflare
// Workers (OpenNext) build: OpenNext copies the traced files from
// .next/standalone into .open-next/middleware/node_modules, where
// the nested vendored folder does not exist, and esbuild fails on
// the rewritten relative require.
//
// The fix now keeps the bare specifier and makes sure the package
// sits at .next/standalone/node_modules/@prisma/client — the exact
// place both Node standalone and the OpenNext trace copy expect.
//
// Idempotent: safe to run after every build. Wired into `npm run
// build` right after prune-standalone.
// ─────────────────────────────────────────────────────────────

import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = process.cwd()
const PRISMA_CLIENT = join(ROOT, 'node_modules', '@prisma', 'client')
const STANDALONE_NM = join(ROOT, '.next', 'standalone', 'node_modules')
const GENERATED = join(STANDALONE_NM, '.prisma', 'client')
const STANDALONE_CLIENT = join(STANDALONE_NM, '@prisma', 'client')

if (!existsSync(GENERATED)) {
  console.log('[prisma-runtime] no standalone .prisma/client — nothing to do')
  process.exit(0)
}
if (!existsSync(PRISMA_CLIENT)) {
  console.error('[prisma-runtime] node_modules/@prisma/client missing — run prisma generate first')
  process.exit(1)
}

// 1. Make sure @prisma/client (with runtime/library.js) is inside the
//    standalone node_modules, where the bare require resolves from both
//    .next/standalone and OpenNext's .open-next/middleware bundle.
if (!existsSync(join(STANDALONE_CLIENT, 'runtime', 'library.js'))) {
  mkdirSync(join(STANDALONE_NM, '@prisma'), { recursive: true })
  cpSync(PRISMA_CLIENT, STANDALONE_CLIENT, { recursive: true })
  console.log('[prisma-runtime] copied @prisma/client into standalone node_modules')
} else {
  console.log('[prisma-runtime] standalone @prisma/client already present')
}

// 2. Drop the old nested vendored copy if an earlier build left one behind.
const nested = join(GENERATED, 'node_modules')
if (existsSync(nested)) {
  rmSync(nested, { recursive: true, force: true })
  console.log('[prisma-runtime] removed old nested @prisma/client copy')
}

// 3. Keep (or restore) the bare runtime requires. index.js is the only
//    server-side entry that loads the runtime; edge/wasm/default are
//    normalised too so a stale rewrite can never reach OpenNext.
let patched = 0
for (const file of ['index.js', 'edge.js', 'wasm.js', 'default.js']) {
  const p = join(GENERATED, file)
  if (!existsSync(p)) continue
  const src = readFileSync(p, 'utf8')
  const next = src.replaceAll(
    /require\((['"])\.\/node_modules\/@prisma\/client\/runtime\//g,
    (m, q) => `require(${q}@prisma/client/runtime/`,
  )
  if (next !== src) {
    writeFileSync(p, next)
    patched++
    console.log(`[prisma-runtime] restored bare runtime requires in ${file}`)
  }
}
console.log(`[prisma-runtime] done — ${patched} file(s) patched`)
