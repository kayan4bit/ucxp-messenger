const fs = require('fs')
const path = require('path')
const bad = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F\u200B\u200C\u200D\u2060\uFEFF]/
function walk(d) {
  let hits = []
  let entries
  try { entries = fs.readdirSync(d, { withFileTypes: true }) } catch { return hits }
  for (const e of entries) {
    const p = path.join(d, e.name)
    if (e.isDirectory()) {
      if (['node_modules', '.next', '.git', '.staging', 'tool-results', 'agent-ctx', 'examples', 'skills'].includes(e.name)) continue
      hits = hits.concat(walk(p))
    } else if (/\.(ts|tsx|js|mjs|json|prisma|css|webmanifest|md)$/.test(e.name)) {
      try {
        const s = fs.readFileSync(p, 'utf8')
        const lines = s.split('\n')
        const badLines = lines.map((l, i) => (bad.test(l) ? i + 1 : null)).filter(Boolean)
        if (badLines.length) hits.push(p + ' lines:' + badLines.join(','))
      } catch {}
    }
  }
  return hits
}
const hits = walk('src').concat(walk('public'), walk('prisma'))
console.log(hits.length ? hits.join('\n') : 'CLEAN — no invisible chars in src/public/prisma')
