# UCXP MESSENGER — SYSTEM ARCHITECTURE

_Last updated: 2026-11-25 (privacy-system release). Every claim here mirrors the code in this repository._

## 1. High-level topology

```
┌──────────────────────────────────────────────────────────────────────┐
│ LIVE DEPLOYMENT (platform)                                           │
│  /app/start.sh → Caddy(:81) ──► next-service-dist/server.js (:3000)  │
│                              └─► mini-service erkama-realtime (:3005)│
│  DB: /app/db/custom.db (SQLite/WAL) + db/accounts/*.json mirrors     │
└───────────────▲──────────────────────────────────────────────────────┘
                │ live→workspace auto-sync (60s, scripts/auto-sync-live.mjs)
┌───────────────┴──────────────────────────────────────────────────────┐
│ WORKSPACE (this repo, sandbox)                                       │
│  dev server: bun run dev (next dev -p 3000)                          │
│  relay: mini-services/erkama-realtime (bun --hot, port 3005)         │
│  watchdog + durability boot hooks (instrumentation.ts)               │
└──────────────────────────────────────────────────────────────────────┘
```

- The platform deploys the workspace on commit: it packages `next-service-dist`
  (standalone Next output) + `db/` + `start.sh` and boots it behind Caddy.
- Deploy failure mode history: a sandbox reboot mid-deploy kills the pipeline
  (`/tmp/boot-timeline.log`), while the packaged artifact itself boots fine —
  verified by simulation on 2026-11-25 (Ready in 181 ms, 5 users intact).

## 2. Process map

| Process | Port | Source | Role |
|---|---|---|---|
| Next.js app (dev/prod) | 3000 | `src/app/**` | UI + all REST APIs |
| erkama-realtime relay | 3005 | `mini-services/erkama-realtime/index.ts` | socket.io presence/typing/receipts/call signaling |
| Caddy gateway | 81 | `Caddyfile` | single external port; `?XTransformPort=` pinned to 3000/3005 |
| auto-sync daemon | — | `scripts/auto-sync-live.mjs` | pulls live DB → workspace every 60 s (tombstone-aware) |
| watchdog | — | `scripts/watchdog.sh` | supervises dev server + sync daemon |

## 3. Frontend architecture

- **Framework**: Next.js 16 App Router, React 19, TypeScript strict.
- **Active UI**: `src/components/ucxp/**` rendered by `src/app/page.tsx`
  (phase router: BetaGate → SignIn/VaultUnlock/BannedScreen → ChatApp).
  `src/components/erkama/**` is the parallel legacy variant — NOT wired into
  `page.tsx`; it receives audit fixes but not new features (documented drift).
- **State**: single zustand store `src/lib/store.ts` (identity, vault, E2EE
  session state, threads, contacts, statuses, privacy center state) +
  `src/lib/calls.ts` (WebRTC call store) — both client-only.
- **i18n**: `src/lib/i18n/` — 6 dictionaries (en/nl/de/tr/ar/ru) typed so the
  build fails if a translation is missing.
- **Styling**: Tailwind 4 + custom dot-matrix theme tokens (`erk-*` colors);
  shadcn/ui primitives under `src/components/ui`.

## 4. The privacy system (new)

```
src/lib/privacy/
  face-engine.ts        MediaPipe FaceDetector wrapper (self-hosted WASM)
                        + IoU FaceTracker + renderAnonymized (blur/pixel/solid)
  image-anonymizer.ts   image pipeline used by the FaceEditor
  video-anonymizer.ts   file video pipeline (rVFC loop + MediaRecorder + recheck)
  call-anonymizer.ts    real-time outgoing-video processor (fail-closed)
  meta-strip.ts         JPEG/PNG/WebP metadata inspector + canvas re-encode strip
  pii-guard.ts          on-device PII + phishing link heuristics
  contracts.ts          ServerPrivacy / ClientPrivacyPrefs DTOs
  registry.ts           the honest feature matrix (~250 rows) driving the dashboard
src/lib/privacy-server.ts  server enforcement helpers (blocks, audiences, stripping)
src/components/privacy/
  face-editor.tsx       image anonymization modal (chat attach flow)
  video-privacy-modal.tsx  video anonymization modal (big-file flow)
  privacy-dashboard.tsx central PRIVACY CENTER (Part 3 of the spec)
public/mediapipe/       self-hosted model (blaze_face_short_range.tflite) + WASM
```

Server enforcement points (all verified by `scripts/privacy-enforcement-test.mjs`, 20/20):

| Gate | Route(s) | Behaviour |
|---|---|---|
| BlockRecord | messages POST, conversations POST, contacts POST, members POST, push/call-ring, status audience | 403, both directions |
| whoCanMessage | conversations POST, messages POST (DIRECT) | 403 `MESSAGES_RESTRICTED` unless entitled |
| whoCanCall | push/call-ring | filtered targets / 403 when none entitled |
| whoCanInvite | conversations POST (GROUP), members POST | 403 |
| searchVisible | users GET | hidden from directory |
| showAvatar/showOnline/showLastSeen | users GET (batch strip), toPublicUser | fields stripped for non-entitled viewers |
| TOTP | auth/login + auth/totp | second factor gate on login |

## 5. Encryption architecture (summary — full detail in ENCRYPTION.md)

- Identity: ECDH P-256 + ECDSA P-256, generated client-side at registration.
- Async messaging: X3DH-style signed prekeys + Megolm-style group ratchet
  (`ratchetOut`/`ratchetIn`) with hash-chained cipher log.
- Storage: server only ever holds AES-256-GCM ciphertext + IVs + signatures.
- Vault: SSSS-style passphrase-sealed key backup (client-encrypted blob).
- Privacy AI: on-device only; detection model emits bounding boxes — never
  identities; nothing about media or camera frames leaves the device.

## 6. Data durability (why "the JSONs" exist)

- `db/custom.db` — primary SQLite (WAL mode).
- `db/accounts/<userId>.json|.snap` — per-user account snapshots written by the
  hash-chained AccountLedger reconcile (boot) — survive DB wipes.
- `db/messages/<userId>.json` — per-user mailbox tiers (contacts/conversations/
  messages) used by the entity-store hydrate path.
- `db/groups/<groupId>.json` — group tier (roster + mirrored messages).
- `db/sync/live-export-snapshot.json` — last live export pulled by auto-sync.
- GDPR: deletion appends a `DELETED` tombstone to AccountLedger (chain-verified)
  and removes disk mirrors — the boot reconcile and the live→workspace sync
  both honour tombstones, so a deleted account cannot resurrect.

## 7. Dependency inventory (runtime)

- next 16.x (standalone output), react 19, zustand, socket.io-client
- @prisma/client 6 (SQLite), web-push, z-ai-web-dev-sdk (server-only, moderation review)
- @mediapipe/tasks-vision 1.2.3 (client, lazy-loaded — self-hosted assets)
- lucide-react, date-fns, tailwind 4 toolchain
- Dev: bun, eslint 9 flat config, typescript 5
