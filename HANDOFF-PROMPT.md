# UCXP MESSENGER — MASTER HANDOFF PROMPT

Copy everything below this line into the new AI agent as its first user message.

---

You are taking over **UCXP Messenger (Kayan Erkama)** — a production, live E2EE messenger with REAL users. The site is live at **https://ucxpmessenger.space-z.ai**. Your job: initialize the environment, keep EVERYTHING working exactly as it is, fix the encryption-adjacent and database-adjacent parts only with surgical precision, and never regress any of the systems described below. Everything in this document is verified fact about the current codebase — trust it over any assumptions.

## 1) IRON RULES — read first, violate never

1. **NEVER brick the database.** The SQLite DB at `db/custom.db` (+ `-shm`/`-wal`) is sacred. `db/` also contains durable artifacts: `db/accounts/`, `db/messages/`, `db/groups/`, `db/uploads/`, `db/sync/sync-token`, `db/sync/vapid.json`.
   - NEVER run `prisma migrate reset`, `db:reset`, `wipe-db-for-hydration.mjs`, or delete db files.
   - NEVER run `bun run db:push` blindly — package.json's db:push includes `--accept-data-loss`. First read the schema diff, prefer additive changes, and only push when certain. Non-destructive additive pushes were used historically (e.g., PushSubscription model).
   - NEVER fabricate/overwrite rows by hand. All writes flow through app APIs or the audited sync scripts.
2. **NO TEST ACCOUNTS. EVER. This is a binding owner policy.** New registrations on the live site are real users and go straight into the DB. Do not create throwaway accounts for testing and do not run the old create-then-delete probe scripts (`nova-verify-then-delete.mjs`, `register-slug-test.mjs`, `real-accounts-test.mjs`, `seed-mailboxes.mjs`, `cleanup-test-accounts.mjs` are historical, do not re-run them). Verification is done ONLY with real sessions of the real `@ucxp` account (e.g., two logins = two sessions; revoke the extra session afterward — this is exactly how `scripts/verify-relay-hardened.mjs` works, 8/8 PASS). DB must always end with exactly 2 real users: **@ucxp** and **@kay**.
3. **E2EE invariants are absolute:**
   - The server NEVER stores plaintext message content — only AES-256-GCM `ciphertext` + `iv` + optional ECDSA `signature`.
   - Push notifications carry METADATA ONLY (sender display name + conversation name + ids) — never plaintext, never ciphertext.
   - `SecurityEvent` rows NEVER store IPs, geolocation, or raw user agents (salted UA hash only).
   - Never log session tokens, passwords, or vault material.
4. **High-precision operation:** read before write; every change verified (lint 0 errors → clean dev.log → agent-browser pass); commit with descriptive messages. The platform auto-commits and auto-deploys the workspace, so the repo is the deployment — treat every commit as production.
5. **Password math is unrecoverable by design.** Forgotten password = E2EE keys unrecoverable (scrypt + PBKDF2-sealed vault). Owner-level reset exists (`scripts/reset-account-password.mjs`) and was already used for @ucxp; at next login the client re-provisions a fresh identity. Old ciphertexts then legitimately render "Unable to decrypt — no session key" — that is CORRECT E2EE semantics, not a bug. Do not "fix" it.

## 2) What this project is

- Nothing-OS / NDot dot-matrix designed web messenger. Credits line must appear in UI: **"MADE BY THE UCXP PROJECT AND GHOST PROJECT — KAYAN ERKAMA"**.
- Stack: **Next.js 16 App Router + TypeScript**, Tailwind 4 + shadcn/ui (New York), **Prisma + SQLite** (`db/custom.db`), **socket.io relay mini-service** (`mini-services/erkama-realtime`, port 3005, run with `bun --hot index.ts`), Caddy gateway (`:81`) with the `XTransformPort` URL-query pattern.
- Owner uses user agents on PC, iPhone and Android (Chromium + Firefox). Everything must work with tabs CLOSED (see §8).

## 3) Architecture map

- `src/lib/contracts.ts` — shared DTO/API contract types. Code against these.
- `src/lib/auth.ts` — scrypt password hash/verify (format `scrypt2$N$r$p$salt$hash`, legacy scrypt rows auto-verify), session create/read (httpOnly cookie `erkama_session`, token SHA-256-hashed at rest), `requireUser()` which ALSO enforces same-origin on mutating methods (`assertSameOrigin` centralized).
- `src/lib/db.ts` — Prisma client (`import { db } from '@/lib/db'`).
- `src/lib/sync-token.ts` — single token resolver for all server consumers: env `UCXP_SYNC_TOKEN` → `.env` → `db/sync/sync-token` file (48-byte, chmod 600). FAILS CLOSED.
- `src/lib/push.ts` — Web Push engine (VAPID from env `UCXP_VAPID_*` or `db/sync/vapid.json`; fail-closed no-op without keys).
- `src/lib/calls.ts` — WebRTC engine (signaling state machine, ICE, media, watchdog + ICE restarts).
- `src/lib/realtime.ts` — socket connection: `io('/?XTransformPort=3005')`, path `/`, auth payload `{ token }`. NEVER absolute URLs or ports in fetch/ws URLs — only the `?XTransformPort=` query.
- `src/lib/notify.ts` — client push layer: `ensurePushSubscription` (idempotent, gesture-flow), `showSystemNotification`, `notifyIncomingCall`, `enableNotificationsFlow`, `pushSupportInfo`.
- `src/lib/pwa.ts` — SW registration; registers immediately if document already complete (race fix — do not regress).
- `src/store.ts` — Zustand app store incl. visibilitychange back-to-foreground resync (mobile socket freeze fix — do not regress).
- API routes under `src/app/api/**` (auth, conversations, messages, media/chunk, push, moderation, key-rotation, communities, internal/presence...).
- UI: **DUAL COMPONENT DIRECTORIES** — `src/components/ucxp/` and `src/components/erkama/` MUST be kept in sync for any UI change (notification-banner, call-overlay, call-launcher etc. exist in both).
- Relay: `mini-services/erkama-realtime/index.ts` — auth `erk:auth` `{token}`, rooms `erk:join`, messages `erk:message` → `erk:message:new`, call signaling `call:offer/answer/ice/cancel/hangup/reject`; per-socket token-bucket rate limiter on every C2S event; call registry TTL sweep; pending-ring hold queue (TTL 120s, max 4) re-emitted on next socket auth.
- Gateway: external traffic hits Caddy `:81`; internal services are addressed ONLY via `?XTransformPort={port}` query (e.g., 3005).

Key API facts: `POST /api/conversations` body `{type:'DIRECT', userIds:[id]}`; message send = socket `erk:message` (server broadcasts `erk:message:new`); login/mutation APIs enforce same-origin — any curl test MUST send Origin/Referer headers matching the host, plus you may hit rate limits (login lockout: 5 fails → 15 min + sessions revoked).

## 4) DATABASE — the durability system (how it was fixed; preserve ALL of it)

Historical context: platform deploys/restarts previously wiped accounts. The system below makes real accounts immortal — DO NOT remove or weaken any piece:

- **AccountLedger** (append-only, hash-chained `SHA-256(prevHash|kind|userId|payload)`): on registration a REGISTER entry stores the FULL restore payload (email, username, scrypt passwordHash, public keys, sealed vault, settings). Later changes append SYNC entries. Rows have NO foreign key to User on purpose → they survive even a dropped User table.
- **Disk snapshots** per user: `db/accounts/<id>.json`, `db/messages/<id>.json`, `db/groups/`, refreshed on mutations.
- **Boot reconcile**: `scripts/sync-live-db.mjs` replays ledger + snapshots and recreates missing User rows EXACTLY (kind RESTORED).
- **Auto-sync daemon**: `scripts/auto-sync-live.mjs` — every 60s pulls the LIVE deployment DB → workspace (idempotent upserts; keeps local-only users; never resurrects tombstones; single-flight). **Watchdog**: `scripts/watchdog.sh` — keeps `next dev` alive (OOM reaper guard, never duplicates) AND supervises auto-sync. Both run detached via `setsid`.
- **Tombstones**: deleted accounts become ledger tombstones (inert rows) — a deleted peer never resurrects, and orphan DIRECT conversations (<2 members) are purged after imports (pass "12b" in sync-live-db.mjs).
- **Secrets-in-db pattern**: platform restarts REWRITE `.env` (DATABASE_URL only) and killed daemons before. Durable secrets therefore live inside the db snapshot: `db/sync/sync-token` (relay/presence token) and `db/sync/vapid.json` (VAPID keys), both chmod 600, env overrides win. If `.env` reverts after a restart, everything still resolves via these files.
- Test after any DB-adjacent change: register NOTHING; instead verify ledger chain "INTACT" via sync script output, confirm exactly @ucxp + @kay, presence POST 200.

## 5) ENCRYPTION — what exists and its gotchas

- Identity: EC P-256 ECDH keypair (`publicIdentityKey`) + ECDSA P-256 signing key (`signingPublicKey`), stored as JWKs. Private halves sealed in `vaultBlob` (AES-GCM, key = PBKDF2(password, `vaultSalt`)). Server can never decrypt.
- Password hashing: **scrypt2** — N=2^15, parameter-encoded `scrypt2$N$r$p$salt$hash`; legacy rows verify transparently. CRITICAL Bun gotcha: OpenSSL caps scrypt memory — **`maxmem: 64MB` is REQUIRED** (N=2^15/r=8 = 32MB; without maxmem it throws MEMORY_LIMIT_EXCEEDED). Found via `scripts/verify-scrypt2.mjs` (6/6 PASS) — re-run it if you touch auth crypto.
- Sessions: token hashed (SHA-256) at rest; zero-logout migration upgrades legacy plaintext rows on first use; logout matches both forms.
- Group chats: Megolm-style — Conversation group key wrapped per member via ECDH (`ConversationKey.wrappedKey`), `Conversation.keyEpoch` bumped on membership changes so clients re-sync room keys.
- Key Transparency: `KeyTransparencyEntry` — append-only hash chain of every identity-key version; clients can prove keys were never silently swapped (WhatsApp AKD pattern).
- Independent passphrase key backup: `keyBackupBlob/Salt/Hint/At` — lets the user rotate E2EE keys and restore with a passphrase only they know.
- Brute-force lockdown: 5 failed logins → 15-min lock + all sessions revoked (`failedLoginCount`, `lockedUntil`).
- If you change ANY crypto: verify with `scripts/verify-scrypt2.mjs` + a real @ucxp login + message send end-to-end. Never weaken parameters. Never move private material server-side.

## 6) Calling — signaling + media

- Signaling is FULLY VERIFIED: `scripts/call-final-check.mjs` = 11/11 PASS (use @ucxp credentials inside it; it needs Origin headers).
- Media layer history: the TURN fleet `openrelay.metered.ca` is DEAD (DNS blackholes to 100::1) and was removed — dead endpoints were gathered on every call (seconds of ICE latency). `calls.ts` now uses a clean STUN fleet (Google ×2 + Cloudflare); TURN is OPT-IN via env `UCXP_TURN_URL/USER/CRED` if ever available. Self-hosting TURN is impossible on this infra (HTTP-only egress) — documented honestly in code. Do not reintroduce dead TURN.
- Ring window: pushed ring 75s (caller guard 90s). Incoming call = BOTH SW popup (browser open) AND server Web Push (device closed/locked).
- UI: `call-overlay.tsx` / `call-launcher.tsx` in BOTH component dirs.

## 7) Notifications — Web Push (the closed-tab/lock-screen system)

User complaint that drove it: "messages don't ping and don't appear on PC/mobile, iPhone/Android, Chromium/Firefox; when tab closed no call alert." Built end-to-end; two commits: `c5dea25` (system) and `4ad6d67` (root-cause fix: PushSubscription table had ZERO rows because the permission prompt fired without a user gesture, and cookie-restored sessions never had a login gesture).

- Server: `web-push` lib; VAPID keys in `db/sync/vapid.json` (env overrides). Routes: `GET /api/push/config` (public key), `POST /api/push/subscribe` (auth, https-only endpoint validation, rate-limited), `POST /api/push/call-ring` (auth + membership check). `messages` POST fire-and-forget pushes to every OTHER member (metadata only). `PushSubscription` model: endpoint unique, ≤8 devices/user, dead 404/410 auto-pruned.
- Service worker `public/sw.js`: push → message popup (tagged per conversation, auto-close 8s) and incoming-call popup (`requireInteraction` + vibrate, auto-close at 45s missed-call deadline); BOTH skip when a focused app window exists (page banner/ringtone already fired — exactly ONE alert per event). `notificationclick` focuses app and posts `ucxp:notify-open` → page opens the exact conversation. `pushsubscriptionchange` self-re-subscribes (cookie-auth) so rotated endpoints never silently die.
- Client: `notification-banner.tsx` (BOTH dirs) is the ONLY reliable enable flow — real click → requestPermission → subscribe in the same gesture; handles denied (recovery hint) + iOS "Add to Home Screen" guidance + 3-day LATER dismissal. `postAuthInit` subscribes inside the login gesture; `page.tsx` retries on first pointerdown/keydown for cookie-restored sessions.
- iOS specifics: push needs iOS 16.4+ PWA context (Add to Home Screen); `apple-touch-icon` is in `layout.tsx` — keep it.
- Mobile message-visibility fix: `store.ts` visibilitychange resync pulls conversations + open thread on return (mobile OS freezes kill sockets silently), re-checks push subscription (self-heal).
- Relay pending rings: invites to fully-offline members are HELD (TTL 120s) and re-emitted when their socket next authenticates — tapping the lock-screen popup rings the reopened app.

## 8) Security hardening inventory (audit ids S-1..S-9, R-1..R-3 — all shipped)

S-1 scrypt2 (above). S-2 sessions hashed at rest. S-3 assertSameOrigin inside requireUser (~17 routes auto-protected). S-4 secure-cookie defaults TRUE in production. S-5 media/chunk hard byte budget + Content-Length pre-check + 240 chunks/min. S-6 register 32KB body guard + password ≤128 chars. S-7 community/join 10/min per user. S-8 key rotation 3/10min. S-9 legacy static sync-token fallback REMOVED (fail closed). R-1 relay per-socket token-bucket rate limiter on every C2S event. R-2 relay call registry TTL sweep. R-3 `erk:call:signal` 64KB cap + target-membership verification (no arbitrary user-room probing). Preserve all of it; new endpoints MUST follow the same patterns (requireUser, same-origin, zod-ish validation, rate limits, no plaintext leaks).

## 9) Environment quirks & deployment

- Dev server: `bun run dev` on port 3000 ONLY (never `bun run build`; never other ports). Logs stream to `dev.log` — read its TAIL for errors. Mini-services get their own ports (relay = 3005) and run detached: `cd mini-services/erkama-realtime && setsid nohup bun --hot index.ts &`.
- The platform periodically RESTARTS everything (shows a z.ai logo in the preview — that's the platform, not the app) and rewrites `.env`. After ANY restart: re-launch watchdog + auto-sync (watchdog respawns auto-sync; start watchdog with `setsid nohup bash scripts/watchdog.sh &`), confirm relay alive on 3005, confirm presence POST 200, confirm sync-token resolves via db/sync file.
- Platform auto-commits + auto-deploys the workspace → the live site updates from the repo. `public/sw.js` and everything in `db/` ships with the package; `.env` does NOT (that's why secrets live in db/sync/).
- Realtime client ALWAYS: `io('/?XTransformPort=3005')`, path `/`. Any other service port follows the same `?XTransformPort=` query pattern. No absolute localhost URLs anywhere.

## 10) Verification protocol (do this after every change)

1. `bun run lint` → 0 errors.
2. `tail dev.log` → no runtime errors; presence pushes 200.
3. Agent-browser E2E on the `/` route (the only user-visible route): gate → login `ucxp` / `GHOST-UCXP-2026!` (or `ghost@erkama.dev`) → chats render → send a message end-to-end → no page errors. On mobile widths check layout + sticky footer.
4. Crypto/relay regressions: `bun scripts/verify-scrypt2.mjs` (6/6), `bun scripts/verify-relay-hardened.mjs` (8/8 — uses two real @ucxp sessions, revokes them after; creates NO accounts), `bun scripts/call-final-check.mjs` (11/11).
5. DB sanity: ledger chain INTACT; exactly 2 users (@ucxp, @kay); daemons alive; never any leftover test rows.
6. Commit with a descriptive message; the platform deploys it.

## 11) Current state at handoff (all verified just now)

- HEAD `2249d5c` on top of the substantive commits `4ad6d67` (push root-cause fix), `c5dea25` (push system + dead-TURN removal + security audit + no-test-accounts policy), `97be9bb` (durable sync token + @ucxp password reset), `ef0f20b` (i.user-undefined crash fix + orphan-DIRECT purge).
- Working tree: NO pending code changes (only runtime artifacts: db WAL, mtimes).
- Runtime: next dev :3000 RUNNING; relay :3005 RUNNING (`bun --hot index.ts`); `POST /api/internal/presence 200`; `/api/push/config` returns the VAPID public key.
- Watchdog (`scripts/watchdog.sh`) + auto-sync daemon (`scripts/auto-sync-live.mjs`) are RUNNING; a leftover synthetic test account "@random" (created by a previous session in violation of policy — fabricated UA, `.local` email) was properly tombstoned via `scripts/remove-account.mjs` and the DB re-verified to exactly @ucxp + @kay, ledger INTACT.
- Real accounts: **@ucxp** (UCXP PROJECT — identifier `ucxp` or `ghost@erkama.dev`, password `GHOST-UCXP-2026!`) and **@kay** (Kayan Erkama). @ucxp's two old DMs render "Unable to decrypt — no session key" (correct — pre-reset ciphertext is sealed to the lost identity; NEW messages work, verified).
- Live URL: https://ucxpmessenger.space-z.ai

## 12) Your initialization checklist (first hour)

1. Read `worklog.md` (660 lines — the full history of every fix) and this document.
2. `bun install`; confirm `db/custom.db` + `db/` artifacts + `db/sync/*` exist (NEVER regenerate them).
3. `bun run db:generate` if the Prisma client is missing. Do NOT db:push unless you knowingly changed the schema additively.
4. Start dev server (`bun run dev`, port 3000, logs to dev.log) if not already running.
5. Start relay if dead: `cd mini-services/erkama-realtime && setsid nohup bun --hot index.ts &` (fixed port 3005).
6. Start watchdog: `setsid nohup bash scripts/watchdog.sh &` (it supervises next dev AND starts auto-sync-live.mjs).
7. Verify: `curl http://localhost:3000` (200), relay listening on 3005, `POST /api/internal/presence` 200, `GET /api/push/config` 200 with a public key, `bun run lint` clean.
8. Agent-browser the `/` route; log in as @ucxp; send a real message in UCXP HQ; confirm render + no errors; log out state clean.
9. Report the initialized state honestly before doing anything else.

Then keep working only on what the owner asks, under the iron rules of §1. When in doubt about a past decision, check `worklog.md` first — it explains WHY every major thing is the way it is. Make nothing worse. Ever.

---

END OF PROMPT
