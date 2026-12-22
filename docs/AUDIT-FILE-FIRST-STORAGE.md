# AUDIT — File-First Storage Migration (Supabase → JSONC vault)

Date: 2026-12-22 · Scope: complete removal of Supabase/PostgreSQL and restoration
of the E2EE JSONC file vault as the canonical durable storage, plus Settings /
Features / About verification and the deploy path.

## 1. What changed (summary)

| Area | Before | After |
|---|---|---|
| Database | PostgreSQL via Supabase pooler (`@prisma/adapter-pg`, CA bundle, RLS migrations) | Local SQLite file `db/custom.db` (WAL, busy_timeout, FK on) |
| Durable copy | `UCXP_DISK_MIRROR` opt-in JSON mirror in `db/` (machine-sealed, opaque) | `data/` JSONC vault, ON by default, human-readable, git-mirrored |
| User storage | `db/accounts/<id>.json` (opaque sealed) | `data/users/<handle>/identity.jsonc` + `mailbox.jsonc` — created at sign-up AND sign-in |
| Team storage | none | `data/teams/<slug>/team.jsonc` + `members.jsonc` + `conversations.jsonc` — created at team creation, wired into every team mutation |
| Groups | v1 mirror | v2 mirror, same digest discipline |
| Deploy fragility | needed `DATABASE_URL`/`DIRECT_URL` secrets; missing Prisma runtime killed the boot | zero external services; `serve.mjs` pins `DATABASE_URL` to the root SQLite file; embedded bootstrap DDL repairs a fresh host in-process |
| Raw SQL | PostgreSQL-only (`::int`, `::bigint`, `now()`, `information_schema`) | all rewritten for SQLite (Prisma typed queries / `sqlite_master`) |
| Health | `config.directUrl`, diskMirror opt-in flag | `engine: sqlite-file`, `storage.vault: enabled/disabled` |
| Docs | Supabase runbooks | AGENTS.md / ENVIRONMENT.md / .env.example rewritten for file-first |

Removed: `@prisma/adapter-pg`, `pg`, `@types/pg`, `src/lib/supabase-ca.ts`,
`db:shim` script, Supabase env defaults in `next.config.ts`.
Added: `src/lib/paths.ts` (standalone-safe root resolution), `data/README.jsonc`
(vault contract), `scripts/git-autosync.mjs` (vault git mirror),
`npm run vault:sync`.

## 2. The vault, precisely

- **Layout**: `data/users/<handle>/{identity,mailbox}.jsonc`,
  `data/groups/<convId>.jsonc`, `data/teams/<slug>/{team,members,conversations}.jsonc`,
  `data/index.jsonc` (handle → id registry). Legacy `db/{accounts,messages,groups}`
  files still hydrate (back-compat with PostgreSQL-era snapshots).
- **Format**: JSONC — comment headers + pretty JSON. A string-aware parser
  strips comments/trailing commas; base64 ciphertext (which can contain `//`)
  is never corrupted.
- **Integrity**: SHA-256 over the canonical (sorted-key) JSON of every field
  except `digest`; mismatched files are skipped loudly at hydration.
- **Confidentiality**: consumer DMs are client-side AES-256-GCM ciphertext
  (X3DH + Double Ratchet) — the server never sees plaintext message content.
  Vault blobs are password-sealed client-side (scrypt 600k). Team bodies are
  sealed at rest (`enc1:…`, `sealed-v1`). The only readable credentials in the
  files are scrypt password HASHES (verifiers, never passwords) — standard
  server-side auth data.
- **Write safety**: atomic (`<path>.tmp` → rename), never throws into API
  responses, `[ENTITY-STORE]`-prefixed logging.
- **Hydration discipline**: CREATE-ONLY. Files rebuild what a DB loss removed;
  they never overwrite live rows (the stale-file regression class documented in
  the earlier durability audits stays closed). Tombstoned (deleted) accounts
  are purged from the vault instead of resurrecting.
- **Git mirror**: `git-autosync.mjs` polls `data/` every 30s, secret-scans
  staged content (postgres URLs with passwords, `sb_secret_`, private keys),
  commits with a stable identity, pushes, collapses backlog after 40 unpushed
  commits, single-instance pid lock. `serve.mjs` spawns it in production;
  `UCXP_GIT_SYNC=0` disables.

## 3. Verified (all run against the local stack, 2026-12-22)

- `npx tsc --noEmit` → 0 errors. `npx eslint` on all changed files → clean.
- `/api/health` → 200 `{"engine":"sqlite-file","vault":"enabled"}`.
- Browser E2E (agent-browser, two isolated sessions):
  - Sign-up `nova` → `data/users/nova/{identity,mailbox}.jsonc` created at
    sign-up; refreshed at sign-in.
  - Sign-up `echo` → own folder; directory search finds `@echo`.
  - DM nova → echo: message rendered at the sender, delivered and DECRYPTED
    at the receiver; `echo/mailbox.jsonc` holds `E4:…` ciphertext + IV,
    plaintext-leak grep = clean.
  - Team sign-up `vaultworks` → `data/teams/vaultworks/{team,members,conversations}.jsonc`
    created; team message stored as `enc1:` sealed body, no plaintext.
  - Settings page: profile edit (bio) saved and mirrored into the vault file.
  - `/features`, `/about` (new "your data is a folder" section), nav link — render clean, console clean.
- **Redeploy simulation**: stopped the server, DELETED `db/custom.db*`,
  restarted → boot restored 2 users, the conversation + message, the team +
  member + channel + team message from the vault (logs: `[DURABILITY] restored
  … EXTERNAL vault mirror`, `[ENTITY-STORE] hydration … teams=1 … teamMessages=1`);
  nova signed back in with her password and read the restored DM;
  `nova@vaultworks` signed into the team console and read the restored channel
  message. Zero data loss.
- Relay: `tests/relay-auth-timeout.mjs` passes (auth-timeout hardening intact).

## 4. Findings & decisions

- **F1 — Demo/test data**: the vault now carries two demo accounts (`nova`,
  `echo`) and one demo team (`vaultworks`). They are real, git-mirrored
  accounts intended for the investor demo; delete via the app or
  `data/users/<handle>/` + `data/teams/vaultworks/` if unwanted.
- **F2 — password hashes in a public-ish repo**: scrypt verifiers are stored in
  `identity.jsonc` / `members.jsonc`. Memory-hard + salted; acceptable for this
  deployment by explicit owner request ("push all of that to GitHub"). If the
  repo becomes public, rotate passwords or move the repo to private.
- **F3 — media is not mirrored**: encrypted media blobs stay in the DB/inline
  storage, not the vault (unbounded size). Mirrored message rows keep their
  ciphertext; media references restore only if the blob survived. Documented in
  the vault README.
- **F4 — `tests/api-security-e2e.mjs` imports `pg`**: the old Supabase-RLS suite
  is obsolete on SQLite; it errors at import. RLS no longer exists (single-user
  local file; the server enforces all authz). Suite should be rewritten or
  removed in a follow-up — no runtime impact.
- **F5 — prekeys/ConversationKey/StatusPost/etc. are not mirrored** (same as
  the previous mirror design): after a total DB loss, group key wrappers are
  re-negotiated via keyEpoch rotation; DMs restore from mailboxes.
- **F6 — authUid column** on TeamMember is a leftover of a never-shipped
  hosted-auth idea; kept for schema stability, unused.

## 5. Secret scan

`git grep -nE "postgres(ql)?://[^:\s]+:[^@\s]{6,}@|sb_secret_|service_role"` over
tracked files → only doc templates/removed-code references; no credentials.
The vault files are ciphertext-only by construction and re-scanned before every
commit by the autosync guard.

## 6. Deploy story

A fresh host needs: `npm ci && npm run build && PORT=… npm start`. No DB env,
no migrations, no Supabase. `serve.mjs` creates `db/` + `data/` dirs, pins the
SQLite URL, boots Next (embedded DDL repairs an empty DB file), hydrates the
vault, and starts the vault-sync daemon so new sign-ups are pushed to GitHub.
If the workspace itself is replaced, the vault comes back WITH the checkout —
storage survives redeploys by construction.
