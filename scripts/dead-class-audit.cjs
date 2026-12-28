#!/usr/bin/env node
// Dead-class audit: extracts custom (non-Tailwind) class names from
// the component sources and reports which have NO CSS backing in
// globals.css. Tailwind utilities and framework classes are skipped
// via a heuristic prefix list.
const fs = require('fs')
const path = require('path')

const SRC = path.join(__dirname, '..', 'src')
const CSS = fs.readFileSync(path.join(__dirname, '..', 'src', 'app', 'globals.css'), 'utf8')
const MODULES = ['auth.module.css', 'landing.module.css', 'themes.module.css']
  .map((f) => fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'marketing', f), 'utf8'))
  .join('\n')
const ALL_CSS = CSS + '\n' + MODULES

const TAILWIND_HINT =
  /^(m|p|mt|mb|ml|mr|mx|my|pt|pb|pl|pr|px|py|w|h|min|max|flex|grid|gap|text|font|bg|border|rounded|shadow|overflow|z|top|bottom|left|right|inset|absolute|relative|fixed|sticky|items|justify|self|place|col|row|order|space|divide|size|leading|tracking|antialiased|sr|not|select|cursor|pointer|hidden|block|inline|visible|invisible|opacity|transition|duration|ease|delay|animate|scale|rotate|translate|skew|origin|object|aspect|list|decoration|break|whitespace|truncate|uppercase|lowercase|capitalize|normal|italic|underline|line|tabular|ordinal|sub|super|start|end|center|baseline|stretch|auto|full|none|all|group|peer|dark|light|container|static|isolate|resize|scroll|snap|touch|will|fill|stroke|ring|outline|decoration|no|underline-offset)/

function walk(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p, out)
    else if (/\.(tsx|ts)$/.test(e.name)) out.push(p)
  }
  return out
}

const files = walk(SRC, [])
const used = new Map() // class -> [files]
for (const f of files) {
  const src = fs.readFileSync(f, 'utf8')
  const re = /(?:className|class)=?\{?\s*(?:"([^"]+)"|'([^']+)'|`([^`]+)`)*/g
  // simpler: pull every quoted string inside className context plus all quoted strings at once
  const strings = [...src.matchAll(/"([^"\\]{2,})"/g)].map((m) => m[1])
  for (const s of strings) {
    if (/^[A-Z]/.test(s)) continue // import sources etc.
    for (const cls of s.split(/\s+/)) {
      const c = cls.replace(/^.*:/, '').replace(/^!/, '').replace(/^-/, '')
      if (!c || /^[a-z]-?\d/.test(c) === false && !/^[a-z][a-z0-9-]*$/i.test(c)) continue
      if (TAILWIND_HINT.test(c)) continue
      if (c.length < 4) continue
      used.set(c, (used.get(c) ?? new Set()).add(f.replace(SRC + '/', '')))
    }
  }
}

const missing = []
for (const [cls, set] of used) {
  const defined =
    ALL_CSS.includes('.' + cls) ||
    CSS.includes('@keyframes ' + cls) ||
    ALL_CSS.includes(cls + ' {') ||
    /dynamic/.test(cls)
  if (!defined) missing.push([cls, [...set].slice(0, 3).join(', ')])
}

missing.sort((a, b) => a[0].localeCompare(b[0]))
console.log('CLASSES USED IN JSX BUT WITH NO CSS BACKING:')
for (const [cls, where] of missing) console.log(`  ${cls.padEnd(34)} ${where}`)
console.log(`\n${missing.length} candidate dead classes`)
