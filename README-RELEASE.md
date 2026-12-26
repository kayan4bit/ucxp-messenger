# UCXP Messenger — Complete Release Package (offline)

The in-app download endpoint (`GET /api/download/release`) was **removed** on
2026-12-26 (independent audit finding ISA-009: an app route that streams the
live database and sealed vaults — even owner-gated — is unnecessary risk).
Bundles are now built **offline on the server**, where the credential-bearing
files already live:

```bash
node scripts/make-release-zip.mjs        # → ucxp-source.zip (git HEAD tree)
node scripts/make-complete-release.mjs  # → download/ucxp-messenger-complete-YYYYMMDD.zip
```

The complete bundle layout:

```
ucxp-messenger-complete-YYYYMMDD.zip
├── ucxp-messenger-source.zip   ← the full git-tracked source tree
├── database/
│   ├── custom.db               ← the live SQLite database
│   ├── custom.db-wal           ← WAL sidecar (state completeness)
│   └── custom.db-shm
├── vault/                      ← the sealed data/ vault (same layout)
│   ├── index.jsonc
│   ├── users/<handle>/*.jsonc
│   ├── teams/<slug>/*.jsonc
│   └── groups/...
├── AGENTS.md                   ← how an AI agent runs & extends this repo
├── README-RELEASE.md           ← this file
└── .env.example                ← every supported env var
```

## What is inside (honestly)

- **Source**: every git-tracked file at the moment the bundle was built — all
  bug fixes included. The Postgres connection string is NOT in the source (it
  lives only in the gitignored stage file).
- **Database**: the live accounts, conversations (ciphertext only), sessions
  (hashed tokens), moderation records. It contains **scrypt2 password
  hashes** — treat the ZIP as credential material, store it like a secret.
- **Vault**: the encrypted entity files that mirror to Postgres
  (`pg-vault-bridge`). Message bodies are E2EE ciphertext no one can read
  without the conversation keys (which only exist inside users' sealed vaults,
  which only open with the users' passwords).

## Restore / run on a new machine

```bash
bun install                       # or npm install
bun run db:push                   # create the SQLite schema if missing
mkdir -p db data
cp database/custom.db db/custom.db       # restore accounts
cp -r vault/* data/                       # restore the sealed vault
bun run dev                       # http://localhost:3000
```

To run the exact same production shape as the live site, read
`scripts/deploy/README.md` (single-port bridge: Next + socket.io relay +
Postgres vault mirror).

## Configuring AI agents on this codebase

Hand the agent `AGENTS.md` (included) — it has the stack, the commands, the
"things that bite" list (hydration is create-only, never use `process.cwd()`
for data paths, relay dies on unhandled rejections, etc.), and the AI
integration points (`/api/ai/*`, the moderation reason model, the
z-ai-web-dev-sdk server-side rule). `.env.example` lists every environment
variable with explanations.

## Security notes

- The E2EE model is unchanged by packaging: the server only ever stores
  ciphertext + sealed blobs; the zip is the same bytes it already had.
- Never publish this ZIP (it has password hashes). That is exactly why it is
  built by offline scripts instead of a download route.
- Default admin/owner handles are structural (`ucxp`/`ucxpofficial`) — see
  `OWNER_USERNAMES` in `src/lib/auth.ts`.
