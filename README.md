# UCXP MESSENGER

**A Wire-based end-to-end encrypted messenger for personal chats and teams — web app only, powered by Wire's own engine.**

UCXP MESSENGER is a fork-and-rebuild of [Wire](https://github.com/wireapp), the open-source secure messenger. The upstream Wire monorepo is vendored verbatim in [`wire/`](./wire) (GPL-3.0, © Wire Swiss GmbH), and the application engine is Wire's own cryptography stack:

- **`@wireapp/proteus`** — Wire's Proteus protocol (Axolotl-style double-ratchet E2EE, libsodium)
- Per-device **Cryptobox** (identity keys, one-time prekeys, per-peer sessions) following Wire's client design
- Wire's **store-and-forward relay model**: the server only ever holds opaque ciphertext envelopes addressed per user + device
- Wire's **notification stream** (socket.io relay) for live delivery, typing and presence
- Wire's **calling model**: WebRTC media peer-to-peer (DTLS-SRTP), signaling metadata relayed only

## Features

- Real end-to-end encryption (Proteus double ratchet) — the server can never read messages
- 1:1 chats, self notes, group conversations (personal + company use)
- Photos, GIFs and voice notes — AES-GCM sealed client-side before upload; keys travel only inside the E2EE envelope
- Reactions, message edits and deletes (encrypted content ops, intent-carrying for convergence)
- Calling and video calling (WebRTC mesh, mute / camera controls, live call timer)
- Live typing indicators, presence, read receipts, realtime push
- Multi-device support (each browser is a Wire client with its own identity + prekeys)
- Username-only accounts persisted by the **database connector** (Prisma + SQLite) — usernames survive redeploys
- Installable PWA (`manifest.webmanifest` + service worker)

## Architecture

| Layer | Implementation |
| --- | --- |
| Web app | Next.js 16 + TypeScript + Tailwind 4, Celestia UI (macOS fluid glass shell) |
| Engine | Wire's Proteus via `@wireapp/proteus` (client-side), per-device Cryptobox |
| API | Wire-shaped REST surface (`/api/clients`, `/api/users/:id/prekeys`, `/api/conversations/:id/messages`, `/api/assets`) on Prisma + SQLite |
| Realtime | `mini-services/ucxp-realtime` socket.io relay (:3005) — blind fan-out, never sees plaintext |
| Assets | Client-sealed blobs on disk (`db/assets`), metadata in the connector DB |

## Security model

- Private keys, sessions and the decrypted message cache **never leave the browser** (localStorage, per device)
- The server stores only: usernames, auth hashes, public prekey bundles, opaque ciphertext envelopes, sealed asset blobs
- One-time prekeys are consumed atomically and replenished automatically when the pool runs low
- Assets are AES-GCM encrypted in the browser before upload — the upload endpoint holds unreadable bytes only
- The relay authenticates pushes with a shared secret and never handles message content

## Running

```bash
bun install
bun run db:push
bun run dev          # Next.js on :3000
cd mini-services/ucxp-realtime && bun run dev   # realtime relay on :3005
```

## License

This project is GPL-3.0, same as upstream Wire. The vendored `wire/` tree retains its upstream license headers and notices (© Wire Swiss GmbH). The Wire trademark belongs to Wire Swiss GmbH — this fork is unaffiliated and renames the user-facing product to UCXP MESSENGER.
