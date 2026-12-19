# UCXP MESSENGER

A Wire-based, end-to-end encrypted web messenger with an OS X fluid
Celestia shell. For personal chats between people AND company/team
groups — one app, all conversations.

## What is under the hood

- **Real Wire cryptography**: `@wireapp/proteus` (Wire Swiss GmbH,
  GPL-3.0) — Wire's Proteus double-ratchet E2EE engine. The server
  only ever stores opaque ciphertext envelopes; it can never read
  message content.
- **Wire protocol surface**: users, devices ("clients"), one-time
  prekey bundles, per-recipient-client message envelopes and a
  WebSocket notification stream — the same architecture Wire's
  webapp speaks to its backend, re-implemented on this project's
  Prisma/SQLite database connector.
- **OS X fluid Celestia shell**: pearl-glass macOS-style window,
  aurora background, traffic lights, fluid spring animations.

## Stack

- Next.js 16 (App Router) + TypeScript + Tailwind v4
- Prisma + SQLite (the database lives on the server machine; it is
  never exported and never pushed to any public repository)
- socket.io realtime relay (mini-service on :3005, behind the same
  gateway) for the Wire-style notification stream
- `@wireapp/proteus` for E2EE; framer-motion for the fluid UI

## Run (development)

```
bun install
bun run db:push        # create/refresh the SQLite schema
bun run dev            # Next.js on :3000
cd mini-services/ucxp-realtime && bun run dev   # realtime relay on :3005
```

Environment (`.env`): `DATABASE_URL` (SQLite file path) and
`REALTIME_SECRET` (shared secret guarding the relay's internal
notify hook).

## App / APK installation

The web app is a PWA: installable from the browser ("Install app" /
"Add to Home Screen") on desktop and Android — this is the primary
"app" distribution. A native Android APK wrapper is available via
Capacitor (`capacitor.config.json`, webDir `www/`): build the web
app into `www/`, then `npx cap add android && npx cap sync && npx
cap open android` on a machine with the Android SDK and produce a
signed APK. No native code is required — the shell loads the same
web app.

## License

GPL-3.0 (see LICENSE and ATTRIBUTIONS.md). UCXP MESSENGER
incorporates Wire's open-source components; it is not affiliated
with or endorsed by Wire Swiss GmbH.
