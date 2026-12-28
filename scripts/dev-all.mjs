#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────
// DEV ALL-IN-ONE — `node scripts/dev-all.mjs`
//
// `next dev` alone does NOT start the realtime relay, so a browser
// hitting localhost:3000 sits "REALTIME OFFLINE": messages, presence,
// typing and call rings only arrive after a manual reload (observed
// live as the "message delay" bug). The production entrypoint
// (serve.mjs) always runs both; this is the dev-mode counterpart:
//
//   :3000  next dev                     (pages + API + WS rewrite)
//   :3005  erkama-realtime (bun)         (socket.io relay)
//
// Either Ctrl-C kills both (process group).
// ─────────────────────────────────────────────────────────────
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const root = process.cwd()
const relayEntry = join(root, 'mini-services', 'erkama-realtime', 'index.ts')

function log(tag, chunk) {
  for (const line of String(chunk).split('\n')) {
    if (line.trim()) console.log(`[${tag}] ${line}`)
  }
}

const children = []

function start(cmd, args, tag, color) {
  const p = spawn(cmd, args, { cwd: root, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] })
  p.stdout.on('data', (d) => log(tag, d))
  p.stderr.on('data', (d) => log(tag, d))
  p.on('exit', (code) => {
    console.log(`[${tag}] exited with ${code}`)
    if (!shuttingDown) {
      // One process dying must not leave a half-stack: stop everything.
      shutdown(code ?? 1)
    }
  })
  children.push(p)
  return p
}

let shuttingDown = false
function shutdown(code = 0) {
  if (shuttingDown) return
  shuttingDown = true
  for (const p of children) {
    try { p.kill('SIGTERM') } catch { /* already gone */ }
  }
  setTimeout(() => process.exit(code), 300)
}
process.on('SIGINT', () => shutdown(0))
process.on('SIGTERM', () => shutdown(0))

if (!existsSync(relayEntry)) {
  console.error('[dev-all] relay entry not found — run from the repo root')
  process.exit(1)
}

console.log('[dev-all] starting realtime relay (bun :3005)…')
start('bun', ['run', relayEntry], 'relay')
console.log('[dev-all] starting next dev (:3000)…')
start('npx', ['next', 'dev', '-p', '3000'], 'next')
