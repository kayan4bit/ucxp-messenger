# UCXP Messenger

Private-by-design, end-to-end encrypted messenger. Real-time chat, encrypted calls and a hardened client-side privacy system — wrapped in a liquid-glass UI.

## Features

- **End-to-end encryption** — X3DH prekey agreement, Megolm-style hash ratchet per conversation, AAD-bound ciphertexts, Ed25519 identity signing, password-sealed key vault.
- **Encrypted calls** — WebRTC audio/video with call anonymizer and optional face blur.
- **Privacy system** — client-side face engine (blur/pixelate), image/video anonymizers, metadata stripping, PII guard, ghost mode, IP shield, per-surface read receipts / typing / presence toggles, privacy curtain.
- **Account security** — sessions with live Security Monitor, TOTP 2FA, device pairing via QR, key transparency, remote session revocation.
- **Media** — chunked encrypted uploads, shared-media galleries, GIF search, push notifications (VAPID).
- **Six languages** — English, Nederlands, Deutsch, Türkçe, العربية, Русский.
- **Installable PWA** — offline shell, background alerts.

## Stack

Next.js 16 (App Router, Turbopack) · TypeScript 5 · Tailwind CSS 4 + shadcn/ui · Prisma + SQLite · socket.io realtime service · Bun.

## Quick start

```bash
bun install
bun run db:push
bun scripts/setup-assets.mjs   # restores binary assets (see below)
bun run dev                    # http://localhost:3000
```

Realtime service (WebRTC signaling + live events):

```bash
cd mini-services/erkama-realtime && bun install && bun run dev   # :3005
```

Copy `.env.example` to `.env` if you need a custom `DATABASE_URL`.

## About binary assets

This repository intentionally ships no large binaries verbatim. Everything non-textual is restored **byte-identically** by `scripts/setup-assets.mjs`:

- custom assets (wallpaper, PWA icons, screenshots) are committed as base64 text under `binary-assets/` and decoded here;
- the MediaPipe wasm/js loaders are verified copies of `@mediapipe/tasks-vision@1.2.3` from `node_modules` (run `bun install` first);
- the BlazeFace face-detection model is fetched from Google's storage with a hard sha256 pin.

Every file is sha256-verified after restore. PWA icons can also be regenerated from source with `bun scripts/gen-icons.mjs`.

## Data & privacy model

- `db/` (accounts, message ciphertexts, session keys, VAPID keys) and `upload/` are **never** version-controlled — this repository ships clean.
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
