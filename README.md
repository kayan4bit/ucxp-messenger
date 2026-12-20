# UCXP Messenger

Messenger with client-side message encryption, real-time chat, encrypted calls and privacy controls — wrapped in a liquid-glass UI. This repository has not received an independent security audit and does not claim Signal-equivalent security.

## Features

- **Client-side encryption** — the client implements key agreement, per-conversation ratcheting, authenticated ciphertexts and a password-sealed key vault. Review `docs/ENCRYPTION.md`; this is not a claim of independent verification or Signal equivalence.
- **Encrypted calls** — WebRTC audio/video with call anonymizer and optional face blur.
- **Privacy system** — client-side face engine (blur/pixelate), image/video anonymizers, metadata stripping, PII guard, ghost mode, IP shield, per-surface read receipts / typing / presence toggles, privacy curtain.
- **Account security** — sessions with live Security Monitor, TOTP 2FA, device pairing via QR, key transparency, remote session revocation.
- **Media** — chunked encrypted uploads, shared-media galleries, GIF search, push notifications (VAPID).
- **Six languages** — English, Nederlands, Deutsch, Türkçe, العربية, Русский.
- **Installable PWA** — offline shell, background alerts.

## Stack

Next.js 16 (App Router, Turbopack) · TypeScript 5 · Tailwind CSS 4 + shadcn/ui · Prisma + Supabase PostgreSQL · socket.io realtime service · Node.js.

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

## Supabase and deployment

Supabase PostgreSQL is the source of truth for users, sessions, conversations,
messages, and encrypted metadata. The public app URL and Supabase publishable
key are not database credentials; the server needs the private PostgreSQL
connection strings. Render and Railway deployment definitions are included.
See [docs/OPERATIONS.md](docs/OPERATIONS.md) for setup, migrations, and free-tier
storage limits.

## About binary assets

This repository intentionally ships no large binaries verbatim. Everything non-textual is restored **byte-identically** by `scripts/setup-assets.mjs`:

- custom assets (wallpaper, PWA icons, screenshots) are committed as base64 text under `binary-assets/` and decoded here;
- the MediaPipe wasm/js loaders are verified copies of `@mediapipe/tasks-vision@1.2.3` from `node_modules` (run `bun install` first);
- the BlazeFace face-detection model is fetched from Google's storage with a hard sha256 pin.

Every file is sha256-verified after restore. PWA icons can also be regenerated from source with `bun scripts/gen-icons.mjs`.

## Data & privacy model

- `db/` recovery mirrors and upload files are **never** version-controlled.
- Postgres stores the canonical app records; recovery mirrors and large-upload
  files still require persistent disk or an external object-storage service.
- A fresh install starts with an empty database; accounts are created from the app itself.
- Passwords are unrecoverable by design: scrypt + PBKDF2-sealed vault. Forgotten password means the E2EE identity is re-provisioned — old ciphertexts then legitimately no longer decrypt.

## Documentation

| Doc | Contents |
| --- | --- |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | system structure |
| [docs/ENCRYPTION.md](docs/ENCRYPTION.md) | E2EE design |
| [docs/PRIVACY-SYSTEM.md](docs/PRIVACY-SYSTEM.md) | privacy engine |
| [docs/DATABASE.md](docs/DATABASE.md) | storage model |
| [docs/API.md](docs/API.md) | API surface |
| [docs/OPERATIONS.md](docs/OPERATIONS.md) | ops & scripts |
| [docs/APK-BUILD.md](docs/APK-BUILD.md) | Android packaging |

## Author

UCXP Messenger — designed for your peace of mind.
© Kayan Erkama
