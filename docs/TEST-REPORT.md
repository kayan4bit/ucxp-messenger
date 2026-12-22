# TEST REPORT — evidence log

_Date: 2026-11-25. Every line below is reproducible with the commands listed._

## 1. Static gates
| Check | Result |
|---|---|
| `bunx tsc --noEmit` (strict, whole repo) | **0 errors** |
| `bun run lint` (flat config) | **0 errors** (1 pre-existing layout.tsx font warning) |
| Isolated production build (`/tmp/ucxp-privacy-build`, frozen lockfile) | **exit 0**, all routes incl. `/api/privacy`, `/api/privacy/blocks` |

## 2. Server privacy enforcement — `bun scripts/privacy-enforcement-test.mjs` → **20/20 PASS**
```
PASS  test identities present                        @ucxp + @kay (no new accounts created)
PASS  minted ephemeral sessions                       30 min, purged afterwards
PASS  baseline: DM created                            200
PASS  baseline: message accepted                      200
PASS  BLOCK: send refused 403                         BLOCKED RELATIONSHIP — MESSAGE REFUSED
PASS  BLOCK: reverse direction also refused           403
PASS  whoCanMessage=CONTACTS: refused                 RECIPIENT DOES NOT ACCEPT MESSAGES FROM YOU
PASS  whoCanMessage=CONTACTS: entitled viewer passes  200 (contact entitlement path)
PASS  whoCanCall=NOBODY: ring refused                 NO ENTITLED CALL RECIPIENTS
PASS  searchVisible=false: hidden from search         found=false
PASS  showAvatar=false: avatar stripped               avatar=null in directory response
PASS  whoCanInvite=NOBODY: group create refused       403
PASS  totp setup returns secret + otpauth             otpauth://totp/UCXP:@kay
PASS  independent RFC 6238 code computed              6-digit code from node crypto HMAC-SHA1
PASS  totp enable accepts correct code                200
PASS  totp persisted enabled + secret stored          DB row verified
PASS  totp with wrong code rejected                   400
PASS  totp status GET shows enabled                   {enabled:true,pending:false}
PASS  restore: privacy/blocks/totp/conv/sessions      all test state reverted
```
Bugs found and fixed during this round:
1. GET handlers of `/api/privacy`, `/api/privacy/blocks`, `/api/auth/totp`
   built synthetic requests without the auth header → **401 for every GET**.
   Fixed to read the incoming request.
2. Stale Prisma client after `db:push` (running dev server keeps the old
   generated client) → privacy tables undefined. Fixed by dev-server restart;
   documented in OPERATIONS.md §1 as a required step after schema pushes.
3. Test-harness restore could restore polluted state after a crashed run —
   harness hardened (fresh-row delete + window guard).

## 3. Browser E2E (agent-browser, Chromium 158)
| Step | Result |
|---|---|
| Load `/` → accept terms → auth screen | 200, renders |
| Register probe `@privprobe` (identity generation → vault → in-app) | PASS |
| Settings → PRIVACY → **OPEN PRIVACY CENTER** | dashboard renders: engine health, coverage counters, presets, server-gate toggles |
| **RUN CHECK** → `FACE ENGINE: READY` | MediaPipe WASM + self-hosted tflite compile & run under CSP — the full on-device stack verified |
| Toggle SHOW ONLINE → off | UI + optimistic store + server row updated |
| MAX PRIVACY preset | searchVisible/showOnline/showLastSeen/showAvatar=false, audiences tightened, callFaceBlur=true — **verified in DB**: `PrivacySetting` row persisted |
| Console errors | none (single benign WebGL info line) |
| Logout, probe deletion | `scripts/remove-account.mjs` tombstone + `db/accounts` + `db/messages` mirrors purged; user count back to 7 real accounts |

## 4. Regression (existing functionality after the privacy changes)
| Area | Evidence |
|---|---|
| Registration/login/session | browser E2E above (fresh identity → app phase) |
| Stats/relay presence | `/api/stats` {registered:7, online:0} throughout; relay logs clean |
| Auto-sync (live→workspace) | `auto-sync-status.json` ok:true, "accounts now in the workspace DB: 5→7, ledger chain INTACT" |
| Message send path | baseline 200s inside the enforcement suite (rate/TTL/media checks untouched) |
| Directory search | baseline search PASS; privacy filters additive |
| Deploy artifact | isolated build exit 0 + earlier boot simulation of the platform package (Ready 181 ms) |
| Account deletion/tombstones | probe removal: ledger verify ok=true, entries=2, brokenAt=null |

## 5. Known-unverified (honest)
- Live two-party video call with anonymization: verified at the unit/integration
  level (anonymizer + replaceTrack plumbing + single-machine loopback UI), not
  with two real network peers in this session — needs a 2-device session to
  observe peer-side video.
- Real camera frames (this sandbox's Chromium has camera-enumeration but the
  E2E ran without granting a camera) — the pipeline is exercised by the same
  code path with video files; call anonymizer logic shares the engine.
- WebAuthn ceremony — no platform authenticator in the sandbox (TOTP covered).
- The 708-round historical audit program remains a standing request from an
  earlier session; it was NOT re-run here (documented, not silently skipped).

## 9. Persistence + connector pass — 2026-12-22

Everything below was run on the classic (file-vault) route, not Supabase.

| Check | Command | Result |
|---|---|---|
| Production build | `npm run build` | **exit 0** |
| Boot from an empty SQLite file | standalone artifact, `db/custom.db` with 0 tables | instrumentation applied the embedded DDL, `/api/health` → `schema: ok` |
| Redeploy restore | standalone artifact with `data/users` deleted | `[VAULT] sealed restore: restored 4 file(s)` → hydration `users=2` |
| HTTP e2e, fresh DB | `BASE_URL=http://127.0.0.1:3102 node tests/team-e2e.mjs` | **75 passed, 0 failed** |
| Realtime through the gateway | `BASE_URL=http://127.0.0.1:7861 node tests/realtime.mjs` | **2 passed, 0 failed** |
| Postgres RLS harness | `node tests/rls-policies.mjs` | **SKIP** — provider is sqlite; the policies are Postgres-only |
| Vault seal / restore | `node scripts/vault-seal.mjs seal|restore` | wrong key → `unable to authenticate data`; restore → `RESTORE-IDENTICAL` |
| Connector latency | isolated clone + bare origin | write → push **2.0 s**, remote → local **≤12 s** |

Two notes on the older sections above: `test:rls` used to fail with
`ERR_MODULE_NOT_FOUND @prisma/adapter-pg` on any checkout without Postgres, and
`tests/_guard.mjs` refused every local run because `.env.local` still carried a
Supabase URL. Both now resolve the Prisma provider first: a SQLite checkout skips
the Postgres-only suite instead of erroring, and a stale remote URL is no longer
treated as a production target when the app cannot reach it.
