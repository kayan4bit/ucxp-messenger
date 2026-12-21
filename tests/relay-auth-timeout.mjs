// Regression test: a /api/socket-auth call that never answers must NOT kill
// the relay. Before the fix the discarded `.finally()` promise rejected
// unhandled and Node exited, taking live updates down for every user until the
// supervisor restarted the process.
//
//   UCXP_REALTIME_PORT=3115 node tests/relay-auth-timeout.mjs
//
// Binds the relay on UCXP_REALTIME_PORT (default 3005, the gateway-contract
// port), which must be free. Takes ~25s.
import { fileURLToPath } from 'node:url'
import net from 'node:net'
import { spawn } from 'node:child_process'
import { io } from 'socket.io-client'

const BLACKHOLE = 3999

// The default 3005 is the gateway-contract port, so a developer with the app
// already running (or two CI jobs on one box) collides on it. Pick a free port
// unless the caller pinned one, and pass it to the relay the same way.
async function freePort() {
  const srv = net.createServer()
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const { port } = srv.address()
  await new Promise((r) => srv.close(r))
  return port
}
if (!process.env.UCXP_REALTIME_PORT) {
  process.env.UCXP_REALTIME_PORT = String(await freePort())
}
const sockets = []
const hole = net.createServer((s) => sockets.push(s)) // accept, never reply
await new Promise((r) => hole.listen(BLACKHOLE, '127.0.0.1', r))

const relay = spawn('node', ['--import', 'tsx', 'mini-services/erkama-realtime/index.ts'], {
  cwd: fileURLToPath(new URL('..', import.meta.url)), // repo root — was a hardcoded absolute path from another machine
  env: { ...process.env, UCXP_SOCKET_AUTH_URL: `http://127.0.0.1:${BLACKHOLE}/api/socket-auth` },
  stdio: ['ignore', 'pipe', 'pipe'],
})
let out = ''
relay.stdout.on('data', (d) => { out += d })
relay.stderr.on('data', (d) => { out += d })
let exited = null
relay.on('exit', (code) => { exited = code })

await new Promise((r) => setTimeout(r, 6000))
if (exited !== null) { console.log('FAIL: relay exited before test', exited, out); process.exit(1) }

const PORT = Number(process.env.UCXP_REALTIME_PORT || 3005)
const sock = io(`http://127.0.0.1:${PORT}`, { transports: ['websocket'], reconnection: false })
await new Promise((r) => sock.on('connect', r))
sock.emit('erk:auth', { token: 'deadbeef' })

const started = Date.now()
await new Promise((r) => {
  sock.on('erk:auth:error', () => r())
  sock.on('disconnect', () => r())
  setTimeout(r, 30000)
})
const elapsed = Math.round((Date.now() - started) / 1000)
console.log('auth settled after', elapsed + 's')
await new Promise((r) => setTimeout(r, 3000))
console.log('relay still alive:', exited === null)
console.log('crashed with unhandled rejection:', /triggerUncaughtException|DOMException/.test(out))
console.log('log tail:', out.trim().split('\n').slice(-3).join(' | '))
sock.close(); relay.kill('SIGKILL'); hole.close(); sockets.forEach((s) => s.destroy())
process.exit(exited === null ? 0 : 1)
