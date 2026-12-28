// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — EXPORT KIT GENERATOR.
//
// Builds a single self-sufficient archive that IS the project:
//   • full source tree (minus junk: node_modules/.next/.git/logs)
//   • LIVE database as a compact VACUUM'd SQLite snapshot
//   • per-user durable files (db/accounts/, db/messages/, db/groups/)
//   • durable secrets (db/sync/sync-token, db/sync/vapid.json)
//   • deploy templates: own-domain Caddyfile, systemd units, .env
//   • KIT-README + DEPLOY-OWN-SERVER guide + HANDOFF-PROMPT
//
// Everything discussed/preserved survives graduation: extract the
// kit on any machine (or the owner's own z.ai account) and the
// durability system, auto-sync and per-user .db-file artifacts
// initialize exactly as documented in DEPLOY-OWN-SERVER.md.
//
// Usage: bun scripts/make-export-kit.mjs
// Output: export/ucxp-messenger-kit-<date>.tar.gz (+ sha256)
// ─────────────────────────────────────────────────────────────

import { spawnSync } from 'child_process'
import { PrismaClient } from '@prisma/client'
import {
  cpSync,
  existsSync,
  mkdirSync,
  writeFileSync,
  readdirSync,
  statSync,
  rmSync,
} from 'fs'
import { createHash } from 'crypto'
import path from 'path'

const ROOT = '/home/z/my-project'
const EXPORT_DIR = path.join(ROOT, 'export')
const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')
const NAME = `ucxp-messenger-kit-${stamp}`
const KIT = path.join(EXPORT_DIR, NAME)

// ── skip list (never copied into the kit) ──
const SKIP_DIRS = new Set([
  'node_modules', '.next', '.git', 'export', 'tool-results',
  'agent-ctx', '.turbo', '.vercel',
])
const SKIP_FILES = new Set([
  'dev.log', 'server.log', 'watchdog.log', 'dev.pid', 'test.bundle',
])
const SKIP_EXT = ['.log', '.pid']
const SKIP_DB = new Set(['custom.db-wal', 'custom.db-shm']) // VACUUM replaces custom.db itself

function copyTree(src, dest) {
  mkdirSync(dest, { recursive: true })
  for (const entry of readdirSync(src)) {
    const s = path.join(src, entry)
    const d = path.join(dest, entry)
    const st = statSync(s)
    if (st.isDirectory()) {
      if (SKIP_DIRS.has(entry)) continue
      copyTree(s, d)
    } else {
      if (SKIP_FILES.has(entry)) continue
      if (SKIP_EXT.some((e) => entry.endsWith(e))) continue
      if (src.endsWith('/db') && SKIP_DB.has(entry)) continue
      cpSync(s, d)
    }
  }
}

function sh(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', ...opts })
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed: ${r.stderr || r.stdout}`)
  return r.stdout
}

console.log(`[kit] building ${NAME} ...`)
rmSync(KIT, { recursive: true, force: true })
mkdirSync(EXPORT_DIR, { recursive: true })

// ── 1) source tree (project root mirror) ──
console.log('[kit] copying source tree ...')
copyTree(ROOT, KIT)

// ── 2) live database: compact VACUUM snapshot (no WAL/SHM) ──
console.log('[kit] snapshotting live database (VACUUM INTO) ...')
const vacTarget = path.join(KIT, 'db', 'custom.db')
if (existsSync(vacTarget)) rmSync(vacTarget)
const db = new PrismaClient()
await db.$queryRawUnsafe(`VACUUM INTO '${vacTarget}'`)
const userCount = await db.user.count()
const ledgerCount = await db.accountLedger.count()
const msgCount = await db.message.count()
const users = await db.user.findMany({ select: { username: true, displayName: true } })
await db.$disconnect()

// ── 3) durable secrets sanity (MUST ship) ──
for (const must of ['db/sync/sync-token', 'db/sync/vapid.json']) {
  if (!existsSync(path.join(KIT, must))) throw new Error(`kit is missing required ${must}`)
}

// ── 4) deploy templates ──
console.log('[kit] writing deploy templates ...')
const DEPLOY = path.join(KIT, 'deploy')
mkdirSync(DEPLOY, { recursive: true })

writeFileSync(path.join(DEPLOY, 'Caddyfile.domain'), `# UCXP Messenger — own-domain Caddyfile (auto-HTTPS).
# Same XTransformPort pattern as the platform gateway → ZERO code changes.
# 1. Point your domain's A record at this server (ports 80+443 open).
# 2. Replace "yourdomain.com" below with your real domain.
# 3. caddy start --config /etc/caddy/Caddyfile  (certs are automatic)
#
# HTTPS is REQUIRED for web push / service worker / PWA install.

yourdomain.com {
        @transform_port_query {
                query XTransformPort=*
        }

        handle @transform_port_query {
                reverse_proxy localhost:{query.XTransformPort} {
                        header_up Host {host}
                        header_up X-Forwarded-For {remote_host}
                        header_up X-Forwarded-Proto {scheme}
                        header_up X-Real-IP {remote_host}
                }
        }

        handle {
                reverse_proxy localhost:3000 {
                        header_up Host {host}
                        header_up X-Forwarded-For {remote_host}
                        header_up X-Forwarded-Proto {scheme}
                        header_up X-Real-IP {remote_host}
                }
        }
}
`)

writeFileSync(path.join(DEPLOY, '.env.template'), `# UCXP Messenger — environment (VPS path).
# On a z.ai account the shipped .env already works (same /home/z/my-project path).
DATABASE_URL="file:../db/custom.db"

# ── LIVE↔WORKSPACE AUTO-SYNC (the "database updates when a user signs up" engine)
# Set this to the LIVE URL of the deployment you want pulled INTO this workspace:
UCXP_LIVE_URL="https://your-live-url.example"
# Token: env wins → .env → db/sync/sync-token (the file ships in this kit and
# always works — only set UCXP_SYNC_TOKEN if you rotated it).

# ── OPTIONAL self-hosted TURN for calls (leave empty = clean STUN fleet):
# UCXP_TURN_URL=""
# UCXP_TURN_USER=""
# UCXP_TURN_CRED=""
`)

writeFileSync(path.join(DEPLOY, 'ucxp-next.service'), `[Unit]
Description=UCXP Messenger (Next.js)
After=network.target

[Service]
Type=simple
User=www-data
WorkingDirectory=/opt/ucxp
Environment=NODE_ENV=production
ExecStart=/usr/local/bin/bun .next/standalone/server.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
`)

writeFileSync(path.join(DEPLOY, 'ucxp-relay.service'), `[Unit]
Description=UCXP Messenger realtime relay (socket.io :3005)
After=network.target ucxp-next.service

[Service]
Type=simple
User=www-data
WorkingDirectory=/opt/ucxp/mini-services/erkama-realtime
ExecStart=/usr/local/bin/bun index.ts
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
`)

writeFileSync(path.join(DEPLOY, 'ucxp-sync.service'), `[Unit]
Description=UCXP live->workspace auto-sync daemon (database updates on every signup)
After=network.target

[Service]
Type=simple
User=www-data
WorkingDirectory=/opt/ucxp
Environment=UCXP_SYNC_INTERVAL_MS=60000
ExecStart=/usr/local/bin/bun scripts/auto-sync-live.mjs
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
`)

writeFileSync(path.join(DEPLOY, 'DEPLOY-OWN-SERVER.md'), `# UCXP MESSENGER — DEPLOY ON YOUR OWN ACCOUNT (graduation survival guide)

This kit **IS the project**. Extract it anywhere and it is ready to boot:
the full source, the live database (both real accounts + hash-chained
AccountLedger), the **per-user durable files** (\`db/accounts/<id>.json\`,
\`db/messages/<id>.json\` — the "every user gets their own .db file" system),
and the durable secrets (\`db/sync/sync-token\`, \`db/sync/vapid.json\`).

## What keeps working automatically (zero config)

- **Signup → database + per-user files**: the register API writes the User row,
  a REGISTER entry in the hash-chained \`AccountLedger\`, AND the per-user files
  \`db/accounts/<id>.json\` + \`db/messages/<id>.json\` — plain app code, works on
  any host, any account, forever.
- **Self-healing**: if the User table is ever lost, the ledger + per-user files
  replay and recreate every account EXACTLY (username, password hash, E2EE keys,
  sealed vault, messages). Tampering is provable (SHA-256 chain).
- **Push notifications**: VAPID keys ship in \`db/sync/vapid.json\` — notifications
  keep working with no re-setup (env \`UCXP_VAPID_*\` overrides if ever needed).
- **Durability watchdog**: on a z.ai account, \`.zscripts/dev.sh\` auto-starts
  \`scripts/watchdog.sh\` on every boot/restart → keeps the dev server alive and
  supervises the auto-sync daemon.

---

## PATH A — your own z.ai account (what you asked for; ~4 steps)

1. **Download this kit** from the school workspace BEFORE losing access
   (export/ucxp-messenger-kit-*.tar.gz — keep a copy on a private drive too).
2. On your own z.ai account: upload + extract the kit into the new project
   root (\`/home/z/my-project\`), so \`src/\`, \`db/\`, \`scripts/\`, \`.zscripts/\`
   all sit at the root. **Do NOT boot before db/ is in place** — the first
   boot runs db:push, which must find the shipped database already in sync.
3. Point sync at YOUR live deployment: after the platform assigns your live
   URL, add one line to \`.env\`:
   \`\`\`
   UCXP_LIVE_URL="https://<your-live-url>.space-z.ai"
   \`\`\`
   (The sync token resolves automatically from \`db/sync/sync-token\`. This makes
   "database updates when a new user signs up" work exactly like here: the
   auto-sync daemon pulls your live DB into the workspace every 60s, replays
   the ledger, and keeps the per-user files fresh.)
4. Boot the project. First-boot sequence (automatic): bun install → db:push
   (no-op: shipped DB already matches schema) → next dev :3000 → relay :3005 →
   watchdog + auto-sync auto-start.

**Verify (do this once, right after first boot):**
- \`.zscripts/auto-sync-live.log\` shows your accounts + \`[SYNC] ledger chain: INTACT\`
- \`GET /api/push/config\` returns a VAPID public key (HTTP 200)
- Log in \`ucxp\` / \`GHOST-UCXP-2026!\` → chats render → send a message → renders.
- Register NOTHING extra — the DB must only ever contain real users.

Keep the school workspace alive until the new account is verified, then the
old live URL can retire. If you want to migrate the LIVE accounts too, run
the sync once FROM the old live URL: \`UCXP_LIVE_URL=<old-url> bun scripts/sync-live-db.mjs\`
— the merge is idempotent and pulls both real accounts into the new workspace.

## PATH B — your own VPS (full ownership; ~30 min)

Prereqs: Ubuntu 22+, a domain (A record → server, ports 80/443 open), bun + caddy:

\`\`\`bash
curl -fsSL https://bun.sh/install | bash          # bun
sudo apt install -y caddy                          # web server + auto-HTTPS
sudo useradd -r -s /usr/sbin/nologin www-data || true
sudo mkdir -p /opt/ucxp && sudo chown www-data:www-data /opt/ucxp
\`\`\`

1. Extract the kit into \`/opt/ucxp\` (as www-data). Copy \`.env\` from
   \`deploy/.env.template\` (set \`UCXP_LIVE_URL\` only if syncing from another deployment).
2. Build once:
   \`\`\`bash
   cd /opt/ucxp
   bun install
   bun run db:generate
   bun run build   # sandbox-only rule "never build" does NOT apply on your own VPS
   \`\`\`
3. Services (systemd):
   \`\`\`bash
   sudo cp deploy/ucxp-next.service deploy/ucxp-relay.service deploy/ucxp-sync.service /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl enable --now ucxp-next ucxp-relay ucxp-sync
   \`\`\`
   (Do NOT run \`scripts/watchdog.sh\` on a VPS — it restarts *dev* mode and would
   fight systemd. \`ucxp-sync.service\` alone provides the signup-sync engine.)
4. HTTPS gateway: edit \`deploy/Caddyfile.domain\` (your domain), install it:
   \`\`\`bash
   sudo cp deploy/Caddyfile.domain /etc/caddy/Caddyfile && sudo systemctl reload caddy
   \`\`\`
   HTTPS is mandatory for web push / service worker / PWA install.
5. Verify: \`curl -s https://yourdomain.com/api/push/config\` → 200 + public key;
   log in; send a message; check \`journalctl -u ucxp-sync -f\` shows \`ok=true\`.

## Updates later

z.ai path: edit code → commit (auto-deploy). VPS path:
\`git pull && bun install && bun run db:generate && bun run build && sudo systemctl restart ucxp-next ucxp-relay\`

## Backups (recommended on any host)

Nightly compact snapshot (cron): \`0 3 * * * sqlite3 /opt/ucxp/db/custom.db ".backup '/backups/db-\$(date +\\%F).db'"\`
(or rerun this kit's VACUUM step). The per-user files in \`db/accounts/\` are
already a second live backup of every account's identity.

## NEVER do (iron rules — see HANDOFF-PROMPT.md §1)

- Never \`prisma migrate reset\` / delete \`db/\` — that is every user's identity.
- Never create test accounts. Ever. Registrations are real users.
- Never weaken the E2EE crypto or put plaintext in push payloads.
`)

writeFileSync(path.join(KIT, 'KIT-README.md'), `# UCXP MESSENGER — EXPORT KIT

This archive IS the runnable project (source + live DB + per-user files + secrets + guides).

QUICK START
1. Extract into a project root (z.ai: /home/z/my-project). NEVER boot before db/ exists.
2. Own z.ai account: deploy/DEPLOY-OWN-SERVER.md → PATH A (4 steps, 1 env var).
3. Own VPS: same guide → PATH B (systemd + Caddy).
4. Verify after first boot: "[SYNC] ledger chain: INTACT" + /api/push/config 200 + @ucxp login.
5. Hand any AI agent the included HANDOFF-PROMPT.md to continue maintenance.

IRON RULES: never reset/delete db/ · never create test accounts · never weaken E2EE.
Full history: worklog.md · Full rules: HANDOFF-PROMPT.md
`)

// ── 5) manifest ──
const manifest = {
  kit: NAME,
  createdAt: new Date().toISOString(),
  headCommit: sh('git', ['rev-parse', '--short', 'HEAD']).trim(),
  contents: {
    source: 'full project tree (minus node_modules/.next/.git/logs)',
    database: 'db/custom.db — VACUUM-compacted live snapshot',
    perUserFiles: 'db/accounts/ db/messages/ db/groups/ (+ db/uploads when present)',
    secrets: 'db/sync/sync-token, db/sync/vapid.json (chmod preserved by cp)',
    deploy: 'deploy/ (Caddyfile.domain, systemd units, .env.template, DEPLOY-OWN-SERVER.md)',
    docs: 'KIT-README.md, HANDOFF-PROMPT.md, worklog.md',
  },
  database: { users, userCount, ledgerEntries: ledgerCount, messages: msgCount },
  ironRules: ['never reset/delete db/', 'never create test accounts', 'never weaken E2EE'],
}
writeFileSync(path.join(KIT, 'KIT-MANIFEST.json'), JSON.stringify(manifest, null, 2))

// ── 6) tar.gz + sha256 ──
console.log('[kit] compressing ...')
const tarPath = path.join(EXPORT_DIR, `${NAME}.tar.gz`)
sh('tar', ['-czf', tarPath, '-C', EXPORT_DIR, NAME])
const sum = sh('sha256sum', [tarPath]).split(' ')[0].trim()

let total = 0
const walk = (d) => {
  for (const e of readdirSync(d)) {
    const s = statSync(path.join(d, e))
    if (s.isDirectory()) walk(path.join(d, e))
    else total += s.size
  }
}
walk(KIT)
const tarSize = statSync(tarPath).size

console.log('──────────────────────────────────────────────')
console.log(`KIT      : ${KIT}`)
console.log(`ARCHIVE  : ${tarPath}`)
console.log(`SIZE     : ${(tarSize / 1024 / 1024).toFixed(1)} MB (unpacked ${(total / 1024 / 1024).toFixed(1)} MB)`)
console.log(`SHA256   : ${sum}`)
console.log(`DB       : ${userCount} users (${users.map((u) => '@' + u.username).join(', ')}), ${ledgerCount} ledger entries, ${msgCount} messages`)
console.log('──────────────────────────────────────────────')
