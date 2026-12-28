---
title: UCXP Messenger
emoji: 💬
colorFrom: blue
colorTo: red
sdk: docker
app_port: 7860
pinned: false
---

# UCXP Messenger

Messenger with client-side message encryption, real-time chat, encrypted calls and privacy controls — wrapped in a liquid-glass UI. Key distribution uses hybrid post-quantum wraps (ECDH P-256 + ML-KEM-1024, NIST FIPS 203), every envelope is padded to fixed size buckets, images are EXIF-stripped client-side before encryption, accounts are username-only (zero PII), and a zero-knowledge BIP-39 recovery kit can reset your password without the server ever learning the phrase. Two independent zero-context security audits are published verbatim under `docs/audit/` — this is not a formal certification, and the protocol has not been formally verified.

## Demo

Three-minute narrated walkthrough, 1920x1080, generated from the running app (see
`docs/DEMO-VIDEO.md` for the pipeline):

[![Watch the walkthrough](docs/demo/ucxp-demo-2026-poster.jpg)](public/demo/ucxp-demo.mp4)

https://github.com/kayan4bit/ucxp-messenger/blob/main/public/demo/ucxp-demo.mp4

It covers the 3D landing page, personal sign-up and the terms gate, a live reply arriving over the
socket relay, disappearing messages and session revocation, the `username@team` door with the
single-manager console, and the deployment story (file-first storage + multi-host).

Earlier, silent recordings:

- https://github.com/kayan4bit/ucxp-messenger/blob/main/docs/media/ucxp-demo.mp4
- https://github.com/kayan4bit/ucxp-messenger/blob/main/docs/demo/ucxp-demo.mp4

## Screens

Fresh captures of the current build (1440x900, real data from a seeded workspace):

| | |
| --- | --- |
| ![Landing](docs/screenshots/landing-hero.png) | ![Teams](docs/screenshots/team-landing.png) |
| Landing page | `/team` — the Teams landing page |
| ![Manager console](docs/screenshots/manager-console.png) | ![Team chat](docs/screenshots/team-chat.png) |
| Team Manager console | Team channel with live messages |



Every screen below is captured from the running build (1280×800 desktop, 390×844 mobile). The full
set lives in [`docs/screenshots/`](docs/screenshots).

| | |
|---|---|
| ![Landing](docs/screenshots/01-landing.jpg) | ![Personal sign-in](docs/screenshots/05-signin-personal.jpg) |
| **Landing** — 3D hero, depth parallax, live session state | **Personal door** — light, blue, `username` + password |
| ![Team sign-in](docs/screenshots/07-signin-team.jpg) | ![Team manager console](docs/screenshots/13-team-console.jpg) |
| **Team door** — ink and violet, `username@team` | **Manager console** — one manager provisions every member |
| ![Team chat](docs/screenshots/14-team-chat.jpg) | ![Personal messenger](docs/screenshots/09-chat-empty.jpg) |
| **Team chat** — `#general`, manager-scoped, self-destruct pill | **Personal messenger** — empty state that explains the product |
| ![Mobile](docs/screenshots/20-mobile-landing.jpg) | ![Demo](docs/screenshots/15-demo-video.jpg) |
| **Mobile** — 390px, same app, no layout breaks | **Demo section** — the recording, on the landing page |
| ![About](docs/screenshots/02-about.jpg) | ![Privacy](docs/screenshots/03-privacy.jpg) |
| **About** | **Privacy policy** |
| ![Personal sign-up](docs/screenshots/06-signup-personal.jpg) | ![Team sign-up](docs/screenshots/08-signup-team.jpg) |
| **Personal sign-up** — one form, no email field anywhere | **Team sign-up** — the creator becomes the workspace's single manager |
| ![Terms](docs/screenshots/04-terms.jpg) | ![Why UCXP](docs/screenshots/17-why-ucxp.jpg) |
| **Terms of service** — the same wording the gate makes you accept | **Why UCXP** — the honest comparison, trade-offs included |
| ![Chat with messages](docs/screenshots/09-chat-messages.jpg) | ![Screens gallery](docs/screenshots/16-screens-gallery.jpg) |
| **A conversation** — ciphertext bubble, delivery state, per-chat controls | **Gallery** — the product tour, on the landing page |
| ![Mobile team door](docs/screenshots/22-mobile-signin-team.jpg) | ![Mobile personal door](docs/screenshots/21-mobile-signin-personal.jpg) |
| **Team door at 390px** | **Personal door at 390px** |
| ![System status](docs/screenshots/18-status.jpg) | ![Security model](docs/screenshots/19-security.jpg) |
| **System status** (`/status`) — live probe, one row per real check | **Security model** (`/security`) — mechanisms and limits, stated plainly |
| ![Investor briefing](docs/screenshots/23-investors.jpg) | ![Changelog](docs/screenshots/24-changelog.jpg) |
| **Investor briefing** (`/investors`) — what is built, what is not, unit economics | **Changelog** (`/changelog`) — every change with the problem it removed |
| ![Press kit](docs/screenshots/25-press.jpg) | ![Social card](docs/screenshots/01-landing.jpg) |
| **Press & brand** (`/press`) — SVG marks, palette, usage rules | **Social card** — generated at `/opengraph-image` for link previews |

Two doors, two products: the personal surface is light and blue, the team surface is ink and
violet with `username@team` handles and a single manager. They never share a form, a cookie or a
row.

## Features

- **Hybrid post-quantum key distribution** — room and session key wraps combine ECDH P-256 with ML-KEM-1024 (NIST FIPS 203) into HKDF(classical ‖ lattice) key-encryption keys (`src/lib/e2ee/pq.ts`); the ML-KEM private half lives only inside your password-sealed vault (vault v2). An adversary who records traffic today must break BOTH primitives tomorrow to unwrap anything.
- **Fixed-bucket packet padding** — every sealed envelope is padded to fixed size buckets (256B → 512B → 1KB → … → 16KB + 4KB steps) with random padding, defeating packet-size traffic analysis; receivers strip it transparently and legacy unpadded envelopes still read.
- **Client-side EXIF/GPS stripping** — images are canvas re-encoded before encryption (camera model, GPS, timestamps and device fingerprints never leave the device) and filenames are neutralized (`src/lib/e2ee/media.ts`).
- **Zero-knowledge password reset** — a 24-word BIP-39 recovery phrase generated client-side derives (a) a phrase-sealed copy of your full key bundle and (b) a PBKDF2-SHA256 fingerprint the server can verify but never invert (`src/lib/recovery.ts`, `/api/auth/reset`). Reset = prove possession → single-use hashed 15-minute token → rotate scrypt2 password + re-sealed vault + revoke every session, with a 5-strike/15-minute lockout on wrong proofs. The server never sees the phrase, the old password or the new one.
- **Duress PIN panic wipe** — arm a 4–12 digit PIN against a zero-knowledge verifier (`/api/account/duress`); entering it on ANY sign-in screen revokes every session instantly. The PIN never crosses the wire.
- **Client-side encryption** — the client implements key agreement, per-conversation ratcheting, authenticated ciphertexts and a password-sealed key vault. Review `docs/ENCRYPTION.md`; this is not a claim of independent verification or Signal equivalence.
- **Honest security limits** — protocol guarantees, the IP Shield's real scope and the realtime revocation model are spelled out in `docs/SECURITY-PROPERTIES.md`.
- **Revocation is immediate** — removing a member evicts their live socket (`erk:conv:revoked`) and re-verification is time-bounded; see `docs/SECURITY-PROPERTIES.md`.
- **Tests can't silently hit production** — suites that create accounts abort unless `DATABASE_URL` is local or `UCXP_ALLOW_REMOTE_TESTS=1` is set.
- **Encrypted calls** — WebRTC audio/video with call anonymizer and optional face blur.
- **Privacy system** — client-side face engine (blur/pixelate), image/video anonymizers, metadata stripping, PII guard, ghost mode, IP shield, per-surface read receipts / typing / presence toggles, privacy curtain.
- **Account security** — sessions with live Security Monitor, TOTP 2FA, device pairing via QR, key transparency, remote session revocation.
- **Media** — chunked encrypted uploads, shared-media galleries, GIF search, push notifications (VAPID).
- **Six languages** — English, Nederlands, Deutsch, Türkçe, العربية, Русский.
- **Installable PWA** — offline shell, background alerts.
- **Public operations surface** — `/status` renders the same `/api/health` probe every host uses for readiness, one row per check (process, PostgreSQL round-trip, schema, pooled and direct URLs, attachment storage), refreshing every 30s. A green build is not evidence that the database answers; this page is.
- **Security model + comparison page** — `/security` documents both encryption regimes (client-side E2EE for personal DMs, epoch-rotated E2EE team channels), the post-quantum hybrid wraps, the zero-knowledge recovery flow, scrypt parameters, session lifetimes and revocation, what metadata the server still sees, the database policies that back the claims, a property-by-property comparison table against Signal / WhatsApp / Telegram (default E2EE, PQ handshake, PQ ratchet, zero-PII signup, sealed sender + padding, EXIF stripping, duress PIN, ZK recovery), and the claims this project explicitly does *not* make.
- **Investor and press surfaces** — `/investors` states what is built and verified, what is explicitly not true yet (no audit, no revenue, no telemetry), why the architecture is the moat and what a round would buy. `/press` ships the marks as SVG with palette, typography and usage rules. `/changelog` records each change with the problem it removed. Link previews use a generated 1200×630 card at `/opengraph-image`.
- **Two doors, one component** — `src/components/marketing/auth-shell.tsx` renders both sign-in surfaces from the same logic, but `data-kind="team"` switches it to a deliberately different identity: ink `#070b14`, violet `#8b6cff`, grid lines, workspace-window mock and `username@team` handles. Personal stays light and blue. New visitors start on the `silk` theme; the theme picker still offers all 31 themes.

## Stack

Next.js 16 (App Router, Turbopack) · TypeScript 5 · Tailwind CSS 4 + shadcn/ui · Prisma (SQLite file-first + optional Postgres mirror) · socket.io realtime service · Node.js · @noble/post-quantum (ML-KEM-1024) · @scure/bip39 (recovery phrases).

> **Prisma schema note (2026-12-27):** `User` gained `pqPubKey`, `recoveryVerifier(+salt)`, `recoveryWrapBlob(+salt)`, `resetFailedCount/resetLockedUntil`, `duressVerifier(+salt)`; `ConversationKey` gained `pqCt` (the ML-KEM ciphertext of hybrid wraps); new model `PasswordResetToken` (hashed single-use reset receipts). Apply with `bun run db:push`. The safe test-account purge lives at `prisma/scripts/cleanup-test-accounts.ts` (dry-run by default, `--execute` to commit; whitelist `memo`, `ucxpofficial`, `ucxpproject`).

## Quick start

```bash
npm ci
npm run db:generate
npm run db:migrate:deploy
npm run dev                     # http://localhost:3000
```

Set `DATABASE_URL` to Supabase's transaction-pooler URI and `DIRECT_URL` to
its direct PostgreSQL URI before running database commands. See
`.env.example`; never commit either connection string.

Realtime service (WebRTC signaling + live events):

```bash
cd mini-services/erkama-realtime && bun install && bun run dev   # :3005
```

## One-click deploy on Render (zero touch)

`render.yaml` is a complete Blueprint. In Render: **New → Blueprint → pick this
repository → Apply**. Render then, with no further input:

1. creates the PostgreSQL instance declared in the file,
2. injects `DATABASE_URL` and `DIRECT_URL` from it (`fromDatabase`),
3. generates a stable `UCXP_AT_REST_KEY` and `UCXP_SYNC_TOKEN` (`generateValue`),
4. builds (`npm ci && prisma generate && npm run build`) and boots (`npm start`),
5. applies the versioned migrations on first boot because `UCXP_AUTO_MIGRATE=1`,
6. keeps the deploy in "starting" until `/api/health` answers 200 — which only
   happens once the database round-trips **and** the expected tables exist.

`UCXP_AUTO_MIGRATE=1` runs `prisma migrate deploy` from the entrypoint
(`scripts/migrate-if-enabled.mjs`), never `db push`. It is idempotent: once the
database is current it does nothing. It is opt-in precisely so that hosts with a
real pre-deploy step can keep migrations out of the boot path
(`preDeployCommand: npx prisma migrate deploy`).

Verified locally end to end: fresh empty database → boot → migrations applied →
`/api/health` `{status: ok, checks: {app: ok, database: ok, schema: ok}}`.

Nothing is left to paste: the two Supabase values are public by design (they
ship to every browser) and are committed in `render.yaml`; the seal key and sync
token are generated by Render. The only variables left unset are the optional
VAPID push keys — without them, push notifications stay off and everything else
works.

Free-plan caveats, stated plainly: the service sleeps after ~15 idle minutes, the
free PostgreSQL instance is time-limited and is deleted when it expires, and a
512 MB instance may not finish a Next 16 production build. For anything meant to
last, use a paid database or point `DATABASE_URL`/`DIRECT_URL` at Supabase.

## Supabase and deployment

Supabase PostgreSQL is the source of truth for users, sessions, conversations,
messages, team workspaces and encrypted metadata. Nothing authoritative lives on
a container filesystem, so a redeploy cannot erase accounts or chats.

The Supabase **project URL and publishable key are not database credentials** —
they are browser-safe values. The server needs the private PostgreSQL connection
strings from Supabase → Project Settings → Database:

| Variable | Purpose | Port |
| --- | --- | --- |
| `DATABASE_URL` | pooled runtime queries (PgBouncer / transaction pooler) | 6543 |
| `DIRECT_URL` | migrations only (`prisma migrate`) | 5432 |
| `NEXT_PUBLIC_SUPABASE_URL` | browser-safe project URL | — |
| `UCXP_AT_REST_KEY` | stable seal key for TOTP secrets and vault snapshots | — |
| `UCXP_AUTO_MIGRATE` | `1` applies versioned migrations at boot (zero-touch hosts) | — |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | browser-safe publishable key | — |
| `UCXP_SYNC_TOKEN` | operator-only endpoints | — |
| `UCXP_AT_REST_KEY` | seals TOTP secrets + team message bodies | — |

`.env.example` lists every name with its purpose. Readiness is exposed at
`GET /api/health` (200 = app + database + schema ready, 503 = degraded).

Deployment definitions: `render.yaml`, `railway.toml`, `vercel.json`,
`fly.toml`, `Dockerfile`, `docker-compose.yml`, `open-next.config.ts`,
`wrangler.jsonc`. No platform runs migrations
automatically — see [docs/OPERATIONS.md](docs/OPERATIONS.md) §9.

## z.ai Spaces / single-port hosts

z.ai Spaces (and Hugging Face Spaces, Fly, Koyeb, Coolify, plain Docker) give
the container **one port**. `scripts/serve.mjs` is the entrypoint for that
world: it starts the Next.js server on `:3000`, the erkama-realtime relay on
`:3005`, and listens on `$PORT` (default `7860`).

Requests carrying `?XTransformPort=3005` — which `src/lib/realtime.ts` already
sends — are proxied to the relay, including the WebSocket upgrade. Everything
else goes to the app. Presence, typing, live delivery and WebRTC call
signalling therefore work on a single-host deployment, with the same browser
contract as the old Caddy gateway.

```bash
npm run build          # Next standalone build
PORT=7860 npm start    # gateway + app + realtime
```

`README.md` carries the Spaces front matter (`sdk: docker`, `app_port: 7860`),
so pointing a Space at this repository needs no extra configuration beyond the
secrets in `docs/OPERATIONS.md` §7.

### What the z.ai "problem deploying the code" page actually means

The Space builds with `.zscripts/build.sh` and starts with `.zscripts/start.sh`,
which serves `next-service-dist/server.js` — so the standalone output has to
exist *and* the container has to reach the port probe. Two things were fixed
here for that contract:

- `build.sh` now exports `NODE_OPTIONS=--max-old-space-size=1536` before
  `bun run build`. `next build` peaks near 1.5 GB; a 512 MB build container is
  OOM-killed and the platform only shows its generic failure page.
- `build.sh` copies `scripts/vault-seal.mjs` and `scripts/git-autosync.mjs` into
  the artifact, and `src/instrumentation.ts` starts the vault restore + git sync
  itself. Previously only `scripts/serve.mjs` did that, and the Space never runs
  `serve.mjs` — so the live site never mirrored a registration to GitHub.

Vault connector details, timings (2 s write → push, ≤12 s remote → local) and the
sealed-snapshot format: [docs/VAULT-CONNECTOR.md](docs/VAULT-CONNECTOR.md).

## Cloudflare Workers / Pages

The app ships an OpenNext Cloudflare target (Workers with static assets):

```bash
npm run build:cf      # opennextjs-cloudflare build  → .open-next/worker.js
npm run preview:cf    # build + local workerd preview
npm run deploy:cf     # build + wrangler deploy
```

`open-next.config.ts` and `wrangler.jsonc` carry the Worker settings:
`compatibility_date = "2026-01-01"`, `compatibility_flags = ["nodejs_compat"]`,
`main = ".open-next/worker.js"`, and the `ASSETS` binding for
`.open-next/assets`. Prisma runs through `@prisma/adapter-pg` on that runtime
(`UCXP_PG_ADAPTER=1` in `wrangler.jsonc` `vars`), because Workers has no native
query engine.

Secrets (never in `vars`):

```bash
npx wrangler secret put DATABASE_URL
npx wrangler secret put DIRECT_URL
npx wrangler secret put UCXP_AT_REST_KEY
```

**Do not commit a `bun.lock`.** OpenNext picks the package manager from the
lockfile, and Cloudflare's build image has no Bun — a stray `bun.lock` makes the
build fail with `/bin/sh: 1: bun: not found`. `package-lock.json` is the only
lockfile in the repository.

## Teams workspaces (`username@team`)

Teams are a **separate identity universe** from consumer accounts:

- members sign in as `alex@acme` at `/team/signin` (or create a workspace at `/team/signup`);
- each workspace has exactly **one manager** — the creator. Only that manager can
  provision, approve, suspend, reset credentials for or remove members, add people
  to channels, change retention settings, or transfer ownership (`/team/console`);
- enforcement exists twice: the Next.js API checks the manager role, and PostgreSQL
  policies plus `SECURITY DEFINER` RPCs refuse non-managers independently;
- team channels are **end-to-end encrypted** with a per-workspace channel key
  (`docs/TEAMS-E2EE.md`): the manager's device seals the key to each member, the
  server stores only ciphertext, and removing or suspending a member rotates the
  key so they can never read what is sent next. Managers govern membership,
  retention and key epochs — never message content. Personal DMs keep their own
  X3DH + double-ratchet E2EE; the two universes share no keys.

Data isolation is structural: separate tables, separate session cookie
(`ucxp_team_session`), every query scoped by the session's `teamId`, and RLS on
every exposed table denying `anon`/`authenticated` direct access to personal data.

The database is not asked to trust the API. Membership is answered by a
`SECURITY DEFINER` function and every policy is written against it, so a leaked
anon key still returns nothing:

```sql
CREATE OR REPLACE FUNCTION public.ucxp_is_conversation_member(p_conversation_id text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public."TeamConversationMember" cm
    JOIN public."TeamMember" m ON m."id" = cm."memberId"
    WHERE cm."conversationId" = p_conversation_id
      AND m."authUid" = public.ucxp_auth_uid()::text
      AND m."status" = 'ACTIVE'
  )
$$;

CREATE POLICY "team_conversation_select_member" ON public."TeamConversation"
  FOR SELECT TO authenticated USING (public.ucxp_is_conversation_member("id"));
```

`tests/rls-policies.mjs` runs 39 assertions as the `authenticated` role against a
real PostgreSQL instance — including the two that catch a re-granted
table-wide `SELECT` on `Profile`.

## One schema, one source of truth

`prisma/migrations/` is the only place schema changes live. SQL dumps that
appear elsewhere in the repository are not applied by any deploy and are not
trusted; if a database was created from one, follow
[docs/SUPABASE-BASELINE.md](docs/SUPABASE-BASELINE.md) to hand control back to
Prisma with `migrate resolve --applied` (no data is touched), then confirm with
`prisma migrate diff` that the schema and the database agree.

## Revoked client grants (`20261221170000_revoke_anon_grants`)

RLS already returned zero rows for `anon` on every table, but `anon` still held
table-level grants on 28 of them. That is defence-in-depth debt: a single
careless future policy turns a grant into an exposure. The migration revokes
`ALL` from `anon` on every public table and from the schema's default privileges,
so a new table starts with no client access at all. The application is unaffected
— it never connects as `anon`; every query goes through the server role.

`tests/rls-policies.mjs` accepts either refusal (`42501`) or zero rows for the
anonymous role, because after this migration the refusal is what happens.

## Revoked client grants (`20261222090000_client_grants_lockdown`)

The follow-up to the anon revoke. `authenticated` still held table-level grants on the nine personal
tables, and both client roles could read Prisma's `_prisma_migrations` bookkeeping table. Every
policy on those personal tables evaluates to `false`, so the grants were dead weight — one careless
policy away from an exposure. The migration revokes them, enables RLS on the bookkeeping table, and
revokes the schema default privileges so a new table starts closed. `tests/rls-policies.mjs` accepts
a refusal or zero rows for the `authenticated` role on those tables, because refusal is what happens
now.

## Tests

```bash
npm run db:validate        # prisma schema validation
npm run test:rls           # 39 assertions executed as the `authenticated` role
npm run test:e2e           # 75 HTTP assertions against a running server
node tests/api-security-e2e.mjs   # 31 isolation / deletion / team / RLS checks
node tests/debug-40.mjs           # 41 checks: routes, JSON contracts, assets, schema, RLS
node tests/debug-80.mjs           # 97 checks: pages, auth lifecycle, isolation, teams, schema
node tests/relay-auth-timeout.mjs # relay survives a hung auth endpoint
npm run test:db-url        # 19: pooled DATABASE_URL normalisation (42P05 guard)
npm run test:public        # 29: security.txt, change-password, headers (needs a running server)
```

`tests/debug-80.mjs` is the wide sweep: fourteen public pages, both gated surfaces, robots/sitemap/
manifest/404, health and JSON-404 contracts, brand assets, security headers, the personal auth
lifecycle, conversation and message isolation with ciphertext payloads, team-surface refusals for
anonymous and personal callers, account deletion with re-authentication, and schema integrity
(migration parity, RLS coverage, grant coverage, indexes, foreign keys). It needs a running server
and a migrated database. Latest run: **97 passed, 0 failed**.

`tests/api-security-e2e.mjs` needs `BASE_URL` plus the database URLs, and
`NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` for the
PostgREST denial checks. The latest run against the live Supabase project is
recorded in [docs/SUPABASE-LIVE-VERIFICATION.md](docs/SUPABASE-LIVE-VERIFICATION.md).

A self-contained build prompt for standing the same product up in a fresh
Bolt.new project (useful when the single-port Space is unavailable) lives in
[docs/BOLT-NEW-BUILD-PROMPT.md](docs/BOLT-NEW-BUILD-PROMPT.md).

`test:public` needs `BASE_URL` pointing at a booted production build
(`npm run build && PORT=3194 node .next/standalone/server.js`). It asserts the
RFC 9116 security contact, the RFC 8615 change-password location, the audit
sections on `/security`, and the headers a browser actually receives. Latest
run: **29 passed, 0 failed**.

`test:db-url` is pure — it pins the pooler rewrite described in
[docs/security/DEPLOYMENT-SECURITY.md](docs/security/DEPLOYMENT-SECURITY.md):
a Supabase `:6543` / PgBouncer URL must carry `pgbouncer=true`, or the second
instance to connect fails every query with `42P05 prepared statement "s2"
already exists`. Latest run: **19 passed, 0 failed**.

`test:rls` needs `DATABASE_URL` pointing at a migrated database; on plain
PostgreSQL apply `scripts/local-supabase-shim.sql` first (it creates the `anon` /
`authenticated` roles, `auth.uid()`, and the Supabase-style table grants so RLS —
not a missing GRANT — decides every row). `test:e2e` needs `BASE_URL`.

`tests/debug-40.mjs` is the broadest single check: it walks every public page,
proves `/chat` and `/app` answer a 307 for an anonymous visitor, asserts the
health contract, the JSON-404 contract, the brand assets and the generated social
card, then reads the catalog — RLS on every table, a policy on every
client-readable table, no client-readable `passwordHash`, the identity helpers
behind the policies, and two execution-level probes (as `anon`, `Message` is
refused; as `authenticated` without a claim, `Profile` matches nothing).

Order matters on plain PostgreSQL: run the shim **before** the migrations so its
`ALTER DEFAULT PRIVILEGES` covers every table the migrations create. Never grant
`SELECT` on `TeamMember` / `TeamSession` at table level afterwards — that
re-exposes `passwordHash` / session token hashes and `test:rls` fails on
`password hashes are not selectable by clients`. Those two tables use
column-level grants (`20261220181000_rls_least_privilege`).

## About binary assets

This repository intentionally ships no large binaries verbatim. Everything non-textual is restored **byte-identically** by `scripts/setup-assets.mjs`:

- custom assets (wallpaper, PWA icons, screenshots) are committed as base64 text under `binary-assets/` and decoded here;
- the MediaPipe wasm/js loaders are verified copies of `@mediapipe/tasks-vision@1.2.3` from `node_modules` (run `bun install` first);
- the BlazeFace face-detection model is fetched from Google's storage with a hard sha256 pin.

Every file is sha256-verified after restore. PWA icons can also be regenerated from source with `bun scripts/gen-icons.mjs`.

## Data & privacy model

- `db/` recovery mirrors and upload files are **never** version-controlled.
- Postgres stores the canonical app records. The app is **stateless by default**:
  disk mirrors and disk-backed chunked uploads are opt-in (`UCXP_DISK_MIRROR=1`,
  `UCXP_UPLOAD_STORAGE=disk`) and only make sense on a host with a real volume.
  Without them, `/api/media/init|chunk|finalize` return 503 and small encrypted
  media is stored in Postgres.
- The opt-in gate covers **reads as well as writes**. The durability reconcile
  (boot pass and the operator-only `reconcile` action) now skips the disk and
  external-vault tiers entirely when `UCXP_DISK_MIRROR` is off, so a stateless
  host can no longer restore an account from a stale `<cwd>/../ucxp-vault` copy
  that the same host refuses to write.
- A fresh install starts with an empty database; accounts are created from the app itself.
- Passwords are unrecoverable by design: scrypt + PBKDF2-sealed vault. Forgotten password means the E2EE identity is re-provisioned — old ciphertexts then legitimately no longer decrypt.

## Documentation

| Doc | Contents |
| --- | --- |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | system structure |
| [SECURITY.md](SECURITY.md) | vulnerability disclosure policy, safe harbour, response times |
| [docs/ENCRYPTION.md](docs/ENCRYPTION.md) | E2EE design (personal DMs) |
| [docs/TEAMS-E2EE.md](docs/TEAMS-E2EE.md) | team workspace E2EE: channel keys, wraps, rotation, what the server cannot read |
| [docs/MULTI-DEVICE-KEYS.md](docs/MULTI-DEVICE-KEYS.md) | multi-device encrypted key sync: password recovery + QR link hand-over |
| [docs/METADATA-PROTECTION.md](docs/METADATA-PROTECTION.md) | what the server can and cannot see, per data category |
| [docs/REPRODUCIBLE-BUILDS.md](docs/REPRODUCIBLE-BUILDS.md) | verify a deployment against a source commit (`/api/build-info`) |
| [docs/GITHUB-VAULT-EXPOSURE.md](docs/GITHUB-VAULT-EXPOSURE.md) | what the committed vault mirror exposed, and the fix |
| [docs/MOBILE-RELEASE.md](docs/MOBILE-RELEASE.md) | Android release checklist, iOS plan |
| [docs/PRIVACY-SYSTEM.md](docs/PRIVACY-SYSTEM.md) | privacy engine |
| [docs/DATABASE.md](docs/DATABASE.md) | storage model |
| [docs/DATABASE-AUDIT.md](docs/DATABASE-AUDIT.md) | 31-table audit: RLS, grants, indexes, orphans, manager invariant |
| [docs/API.md](docs/API.md) | API surface |
| [docs/OPERATIONS.md](docs/OPERATIONS.md) | env vars, migrations, multi-host deploys, teams, test evidence |
| [docs/FREE-HOSTING.md](docs/FREE-HOSTING.md) | ten GitHub-deploy hosts, what each one costs you in constraints |
| [docs/VAULT-CONNECTOR.md](docs/VAULT-CONNECTOR.md) | vault ↔ GitHub connector: 12 s cadence, bidirectional pull, sealed snapshot |
| [docs/AUDIT-2026-12-22.md](docs/AUDIT-2026-12-22.md) | persistence/auth audit: boot reconcile, bootstrap DDL drift, seal key, session TTL |
| [docs/audit/INDEPENDENT-SECURITY-AUDIT-2026-12-26.md](docs/audit/INDEPENDENT-SECURITY-AUDIT-2026-12-26.md) | independent read-only security audit, round 1 (21 findings) and the maintainer response |
| [docs/audit/INDEPENDENT-SECURITY-AUDIT-2026-12-26-ROUND2.md](docs/audit/INDEPENDENT-SECURITY-AUDIT-2026-12-26-ROUND2.md) | independent audit round 2 (9 findings — 7 fixed same day, 2 documented tradeoffs) + triage |
| [docs/CHANGELOG-FEATURE-PACK-100.md](docs/CHANGELOG-FEATURE-PACK-100.md) | the counted 100-item feature/fix pack (messaging, teams, settings, hardening) |
| [docs/ZAI-DEPLOY-DIAGNOSIS.md](docs/ZAI-DEPLOY-DIAGNOSIS.md) | what the z.ai "problem deploying the code" page means and what to check |
| [docs/ZAI-REBUILD-PROMPT.md](docs/ZAI-REBUILD-PROMPT.md) | copy-paste rebuild prompt, the five variables, and why the password stays out of the repo |
| [public/demo/ucxp-demo.mp4](public/demo/ucxp-demo.mp4) | 3:23 narrated walkthrough, re-recorded 2026-12-22 (55 s cut kept at `docs/media/ucxp-demo.mp4`) |
| [docs/APK-BUILD.md](docs/APK-BUILD.md) | Android packaging |

## Author

UCXP Messenger — designed for your peace of mind.
© Kayan Erkama
