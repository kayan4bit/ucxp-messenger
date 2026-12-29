#!/usr/bin/env node
// AUD-DEADUI — verify every delete candidate has ZERO imports anywhere in
// src/ before deletion. Prints one line per candidate: KEEP or DELETE-OK.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const ROOT = process.cwd()
const SRC = join(ROOT, 'src')

// Recursively list files under dir.
function walk(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) walk(p, out)
    else out.push(p)
  }
  return out
}

const allSrc = walk(SRC).filter((f) => /\.(ts|tsx|js|jsx|css|mjs)$/.test(f))
const contents = new Map(allSrc.map((f) => [f, readFileSync(f, 'utf8')]))

/** candidate path → module specifiers that importing files would use */
function specsFor(path) {
  const base = relative(join(ROOT, 'src'), path).replace(/\\/g, '/')
  const noExt = base.replace(/\.(tsx?|jsx?)$/, '')
  const specs = [`@/${noExt}`, `./${noExt}`, `../${noExt}`]
  // also any deeper relative path that ends with the same segments
  const segs = noExt.split('/')
  for (const f of allSrc) {
    const rel = relative(join(f, '..'), join(ROOT, 'src', noExt.replace(/\.(tsx?|jsx?)$/, ''))).replace(/\\/g, '/')
    if (rel) specs.push(rel)
  }
  void segs
  return specs
}

function isImported(path) {
  const specs = specsFor(path)
  const stem = path.replace(/\\/g, '/').replace(/\.(tsx?|jsx?)$/, '').split('/').pop()
  for (const [f, c] of contents) {
    if (f === path) continue
    for (const spec of specs) {
      const re = new RegExp(`from\\s+['"]${spec.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')}['"]|import\\(\\s*['"]${spec.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')}['"]`)
      if (re.test(c)) return { f, spec }
    }
  }
  return null
}

const candidates = process.argv.slice(2)
let deleteCount = 0
let keepCount = 0
for (const c of candidates) {
  const hit = isImported(join(ROOT, c))
  if (hit) {
    keepCount++
    console.log(`KEEP        ${c}  (imported by ${relative(ROOT, hit.f)} via ${hit.spec})`)
  } else {
    deleteCount++
    console.log(`DELETE-OK   ${c}`)
  }
}
console.log(`\ntotal=${candidates.length} delete-ok=${deleteCount} keep=${keepCount}`)
