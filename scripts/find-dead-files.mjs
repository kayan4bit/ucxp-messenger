import { readdirSync, statSync, readFileSync } from 'fs'
import { join, basename, relative } from 'path'
function walk(dir, out = []) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e)
    if (statSync(p).isDirectory()) { if (e !== 'node_modules') walk(p, out) }
    else if (/\.(ts|tsx)$/.test(e)) out.push(p)
  }
  return out
}
const files = walk('src')
const all = files.map((f) => [f, readFileSync(f, 'utf8')])
const dead = []
for (const [f, src] of all) {
  if (f.endsWith('layout.tsx') || f.endsWith('page.tsx') || f.endsWith('route.ts') || f.endsWith('loading.tsx') || f.endsWith('error.tsx') || f.endsWith('not-found.tsx') || f.endsWith('global-error.tsx') || basename(f) === 'instrumentation.ts' || basename(f) === 'proxy.ts') continue
  const base = basename(f).replace(/\.tsx?$/, '')
  if (base === 'index') continue
  const rel = relative('src', f).replace(/\\/g, '/')
  let used = false
  for (const [g, s] of all) {
    if (g === f) continue
    if (s.includes(`/${base}'`) || s.includes(`/${base}")`) || s.includes(`/${rel.replace(/\.tsx?$/, '')}'`) || s.includes(`/${rel.replace(/\.tsx?$/, '')}")`)) { used = true; break }
    if (s.includes(`from './${base}'`) || s.includes(`from '../${base}'`) || s.includes(`from '../../${base}'`)) { used = true; break }
  }
  if (!used) dead.push(rel)
}
console.log(dead.join('\n') || 'no obvious dead files')
