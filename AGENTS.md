# AGENTS.md — UCXP Messenger

Notes for anyone (human or agent) picking this repository up.

## Stack

Next.js 16 (App Router) + TypeScript + Prisma 6 on PostgreSQL (Supabase).
Single-port runtime: `scripts/serve.mjs` binds `$PORT` (default 7860), runs the
Next server on 3000 and the socket.io relay (`mini-services/erkama-realtime`) on
3005, and proxies `?XTransformPort=3005` (including the WebSocket upgrade).

## Commands

```bash
npm run dev                    # Next dev server
npm run build && PORT=7860 npm start   # production, single port
npx tsc --noEmit               # typecheck (must stay clean)
npm run db:validate            # prisma validate
npm run test:rls               # 39 RLS assertions (needs DATABASE_URL)
npm run test:e2e               # 75 HTTP + team assertions (needs BASE_URL)
node tests/api-security-e2e.mjs        # 37 isolation/deletion/team/RLS checks
node tests/realtime.mjs                # relay reachable + rejects bad tokens
node tests/relay-auth-timeout.mjs      # relay survives a hung auth endpoint
```

Local run against Supabase:

```bash
DATABASE_URL=... DIRECT_URL=... UCXP_AT_REST_KEY=... PORT=7860 \
  NODE_ENV=production node scripts/serve.mjs
```

## Environment (names only — never commit values)

`DATABASE_URL` (pooler, 6543) · `DIRECT_URL` (5432, migrations only) ·
`NEXT_PUBLIC_SUPABASE_URL` · `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (both
public/browser-safe) · `UCXP_AT_REST_KEY` · `UCXP_SYNC_TOKEN` ·
`UCXP_ALLOWED_ORIGINS` · `UCXP_PG_ADAPTER` · `DATABASE_CONNECTION_LIMIT` ·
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
- **Prisma through the Supabase pooler is ~5x slower with the native engine**
  than with the pg driver adapter. The adapter is the default; `UCXP_PG_ADAPTER=0`
  reverts.
- **RLS denies everything by direct PostgREST access** on purpose. The browser
  never talks to Postgres; the Next server enforces membership and team-manager
  rules and queries with the privileged connection.
- **Team identity is a separate universe** (`Team`, `TeamMember`, `TeamSession`,
  `TeamConversation`, `TeamMessage`). Never join those tables to consumer
  `User`/`Conversation`/`Message` rows.
- **Only one `MANAGER` per team** — enforced by a unique partial index and
  triggers, plus `requireTeamManager()` in the API layer.
- E2EE identity is sealed with a key derived from the password. Moving auth to
  Supabase Auth would break existing ciphertexts; see
  `docs/SUPABASE-LIVE-VERIFICATION.md` §5 before attempting it.

## Where things live

- `src/lib/store.ts` — the whole client store (auth, conversations, E2EE send
  path `sendText`, boot resync in `postAuthInit`).
- `src/lib/e2ee/` — X3DH, ratchet, composite seals.
- `src/app/api/` — auth, conversations, messages, media, team, owner, health.
- `src/components/shell/` — the messenger UI (chat, list, details, chrome).
- `src/app/team/` — team sign-in/sign-up/console/chat.
- `prisma/migrations/` — versioned SQL, including the RLS policies.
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
