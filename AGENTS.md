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
npm run dev                    # dev server AND the :3005 realtime relay (bun) — use this, NOT bare `next dev` (bare = "message delay": nothing arrives live)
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

## Languages (i18n) — 22 languages

`src/lib/i18n/` — zero-dependency engine. `en` is the full source dict
(`Dict` type); the original five (nl/de/tr/ar/ru) are full dicts; the newer
sixteen (fr es pt it pl uk hi zh ja ko id vi sw he fa ur) are `Partial<Dict>`
high-coverage dicts that fall back to English per key at lookup time. To add
another language: create `dicts/<code>.ts` as `Partial<Dict>`, register it in
`index.tsx` (imports, `Lang` union, `LANGUAGES`, `LOOKUPS`), and add the
`settings.<code>` native-name key to every dictionary. RTL (he/fa/ur/ar) gets
`dir: 'rtl'` and the engine flips `<html dir>` automatically.

## Incoming call screen

The full-bleed ringing surface is `RingingIn` in
`src/components/shell/call-takeover.tsx` (CSS: `ucxp-tk-rin-*` in
`globals.css`): blurred avatar backdrop, concentric pulse rings, big round
ACCEPT/DECLINE. The relay holds offline invites as **pending rings** and
delivers them the moment the recipient's next socket authenticates; logout /
ban / revoke-all now evicts sockets within ~22s via the membership sweep
(`refreshMembership` + `startSweep` in `mini-services/erkama-realtime/index.ts`).

## Release packaging (offline scripts only)

`GET /api/download/release` was **removed** (2026-12-26, audit finding ISA-009:
an in-app route that streamed the live database + sealed vaults was too powerful
to keep, owner-gated or not). Release bundles are now produced **offline on the
server** with the in-repo zero-dep writers:

- `node scripts/make-release-zip.mjs` → `ucxp-source.zip` (git HEAD tree,
  STORE-compressed). Stage build adds:
  `git archive --format=zip -o .zcode-site/stage/ucxp-source.zip HEAD`.
- `node scripts/make-complete-release.mjs` →
  `download/ucxp-messenger-complete-YYYYMMDD.zip` (source + SQLite db + wal/shm
  + vault + docs). It contains credential material (scrypt2 password hashes,
  sealed vault blobs) BY DESIGN — never publish it, never serve it from the
  app. `/download/` is gitignored.

## AI agent integration (this deployment)

- Server-side LLM: `src/app/api/moderation/review/route.ts` uses the
  `z-ai-web-dev-sdk` (`ZAI.create()` → `zai.chat.completions.create`) for the
  image-abuse reason model. That SDK runs server-side only — never import it
  into client components.
- Opt-in drafting assistant: `/api/ai/status` + `/api/ai/assist`, configured
  via `UCXP_AI_BASE_URL` + `UCXP_AI_API_KEY`; the composer hides the control
  when unconfigured.
- Agent configuration for THIS repo is `AGENTS.md` (this file) + the
  `.env.example` names. The release zip carries both, so a fresh machine can
  hand an agent the package and it boots with `bun run dev`.

## 2026-12-26 additions — read before changing these areas

- **Teams are end-to-end encrypted** (`docs/TEAMS-E2EE.md`). Schema: `Team.currentKeyEpoch`,
  `TeamMember.e2ee*`, `TeamMessage.keyEpoch`, model `TeamKeyWrap`. Key management lives in
  `src/app/api/team/keys/route.ts` (server assigns epoch numbers; clients never do). Crypto is
  browser-only in `src/lib/team-e2ee.ts`; orchestration in `src/lib/team-crypto-client.ts`.
  Rules: never import those two files from a server route for decryption; never accept a
  plaintext team send once `currentKeyEpoch > 0`; a password change must re-seal the private
  key in the same request; a credential reset must re-issue (or clear) the key.
- **User settings whitelist** — every new `UserSettings` key must be added to the merge in
  `src/app/api/users/route.ts` or the server response silently reverts the client toggle.
  Current opt-in toggles: `sendWithEnter`, `reducedMotion`, `compactChats` (plus the existing
  privacy toggles). Add i18n keys to all 22 dictionaries in `src/lib/i18n/dicts/`.
- **Theming** — use the skin tokens (`--field`, `--card`, `--card-strong`, `--ink`, `--muted`);
  a hard-coded `#fff` background renders white-on-white on dark skins.
- **Build provenance** — `GET /api/build-info` returns the commit + schema/lockfile hashes;
  set `UCXP_GIT_SHA` in the stage when `.git` is absent.
- **Secrets** — `data/users/` and `data/teams/*/members.jsonc` are gitignored (audit ISA-001).
  Never re-track them; the vault is restored from Postgres at deploy time.
- **Security process** — `SECURITY.md` (disclosure), `docs/REPRODUCIBLE-BUILDS.md`,
  `docs/METADATA-PROTECTION.md`, `docs/MULTI-DEVICE-KEYS.md`, `docs/GITHUB-VAULT-EXPOSURE.md`,
  `docs/MOBILE-RELEASE.md`, and the independent audits (round 1: 21 findings; round 2: 9 findings, 7 fixed same day) + maintainer triage under `docs/audit/`, plus the counted `docs/CHANGELOG-FEATURE-PACK-100.md`.
