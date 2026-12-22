# AGENTS.md — UCXP Messenger

Notes for anyone (human or agent) picking this repository up.

## Stack

Next.js 16 (App Router) + TypeScript + Prisma 6 on a local **SQLite file**.
No external database: the durable copy of every entity is the **JSONC vault**
under `data/` (per-user and per-team folders, E2EE-ciphertext-only, git-mirrored),
and boot hydration rebuilds the SQLite file from that vault.
Single-port runtime: `scripts/serve.mjs` binds `$PORT` (default 7860), runs the
Next server on 3000 and the socket.io relay (`mini-services/erkama-realtime`) on
3005, and proxies `?XTransformPort=3005` (including the WebSocket upgrade).

## Commands

```bash
npm run dev                    # Next dev server
npm run build && PORT=7860 npm start   # production, single port
npx tsc --noEmit               # typecheck (must stay clean)
npm run db:push                # apply prisma/schema.prisma to the local SQLite file
npm run vault:sync             # the data/ git-mirror daemon (serve.mjs starts it too)
node tests/realtime.mjs                # relay reachable + rejects bad tokens
node tests/relay-auth-timeout.mjs      # relay survives a hung auth endpoint
```

Local run (no secrets needed):

```bash
PORT=7860 NODE_ENV=production node scripts/serve.mjs
```

## Environment (names only — never commit values)

`DATABASE_URL` (optional; defaults to the local SQLite file — a postgres://
value is deliberately ignored) · `UCXP_AT_REST_KEY` · `UCXP_SYNC_TOKEN` ·
`UCXP_ALLOWED_ORIGINS` · `UCXP_DISK_MIRROR=0` (opt out of the vault) ·
`UCXP_GIT_SYNC=0` (opt out of the git mirror) ·
`PORT` / `UCXP_APP_PORT` / `UCXP_REALTIME_PORT` / `UCXP_SOCKET_AUTH_URL` ·
`UCXP_VAPID_*`. Full list with explanations: `.env.example`.

## Things that bite

- **`MESSAGE NOT SENT — NO ENCRYPTION KEY FOR THIS CHAT YET (THEY MUST COME
  ONLINE ONCE)`** is by design, not a bug: the recipient has never signed in,
  so no prekey bundle exists to wrap the room key for. Sign in as both users
  before testing delivery.
- **Realtime relay dies on unhandled rejections.** Any promise started from the
  socket auth path must be awaited or `.catch()`-ed; a discarded `.finally()`
  once killed the whole relay (see `tests/relay-auth-timeout.mjs`).
- **SQLite + standalone output:** the app resolves the project root by walking
  up from cwd (`src/lib/paths.ts`), so `db/custom.db` and the `data/` vault
  always live in the REPO ROOT even when cwd is `.next/standalone`. Never use
  `process.cwd()` for data paths.
- **Hydration is CREATE-ONLY.** Vault files rebuild missing DB rows after a
  loss; they never overwrite live rows (a stale file once reverted password
  changes and lifted bans). Digest mismatches are skipped loudly.
- **The JSONC vault is git-tracked on purpose.** Message bodies are E2EE
  ciphertext (client-side) or at-rest-sealed (`enc1:`); `git-autosync.mjs`
  secret-scans staged files before committing. Keep it that way.
- **Team identity is a separate universe** (`Team`, `TeamMember`, `TeamSession`,
  `TeamConversation`, `TeamMessage`) with its own vault folder
  (`data/teams/<slug>/`). Never join those tables to consumer
  `User`/`Conversation`/`Message` rows.
- **Only one `MANAGER` per team** — enforced by `requireTeamManager()` in the
  API layer.
- E2EE identity is sealed with a key derived from the password. Moving auth to
  a hosted IdP would break existing ciphertexts.

## Where things live

- `src/lib/store.ts` — the whole client store (auth, conversations, E2EE send
  path `sendText`, boot resync in `postAuthInit`).
- `src/lib/e2ee/` — X3DH, ratchet, composite seals.
- `src/lib/entity-store.ts` — the JSONC vault: writers, JSONC parser, digests,
  per-user/per-team folders, boot hydration.
- `src/lib/paths.ts` — project-root/data-dir resolution (standalone-safe).
- `scripts/git-autosync.mjs` — vault git mirror (commit+push `data/`).
- `src/app/api/` — auth, conversations, messages, media, team, owner, health.
- `src/components/shell/` — the messenger UI (chat, list, details, chrome).
- `src/app/team/` — team sign-in/sign-up/console/chat.
- `data/README.jsonc` — the vault layout contract.
- `docs/` — architecture, encryption, operations, verification reports.

## Operational notes (session learnings)

- **Boot must never die on a missing database.** `.zscripts/start.sh` and
  `src/lib/db.ts` degrade instead of exiting; `/api/health` names the failing
  check. A dead container is a 412 with no diagnosis — a live one explains
  itself.
- **Plain PostgreSQL needs the Supabase shim first.** Order is
  `scripts/local-supabase-shim.sql` → `prisma migrate deploy`. Running the
  shim *after* migrations re-grants table-wide SELECT and breaks the
  column-level password-hash restriction; two RLS tests catch exactly that.
- **`.lg-pop` had no CSS rule for a long time.** Entrance motion now lives at
  the end of `src/app/globals.css` (`.lg-pop` for menus, `.lg-pop-msg` for
  message rows), both disabled under `prefers-reduced-motion`.
- **AI drafting is opt-in per deployment** (`UCXP_AI_BASE_URL` +
  `UCXP_AI_API_KEY`). `/api/ai/status` gates the composer button so an
  unconfigured host never renders a dead control.
- **Showcase assets are real captures.** `docs/demo/` (mp4 + poster),
  `docs/screenshots/` (curated, un-ignored in `.gitignore`), mirrored to
  `public/demo` and `public/screens` for the landing page.
- **Screenshot harness**: Playwright with `executablePath: /usr/bin/chromium`
  and `--no-sandbox`; personal sign-up needs the terms switch clicked before
  "Enter messenger" becomes enabled.
- **Never let Next inherit the container's `HOSTNAME`.** `start.sh` used to
  export `HOSTNAME="${HOSTNAME:-0.0.0.0}"`, and the shell always has `HOSTNAME`
  set to the container name, so Next bound a single interface (10.x) while
  Caddy proxied to `localhost:3000` — the gateway answered nothing, the health
  check failed, and the platform reported a generic deploy failure while the
  build was perfectly green. `HOSTNAME=0.0.0.0` is now unconditional. Verified
  by unpacking a real `build.sh` artifact and booting it: `Local:
  http://localhost:3000`, landing 200, `/api/health` honest.
