# Bolt.new build prompt

Paste everything between the markers into a fresh Bolt.new project. It describes
the same product this repository implements, sized so a single fresh build can
reproduce it. It is a starting point for a *new* project — it does not replace
this repository, and the security claims below are the ones the code in this
repository can actually back up.

<!-- BEGIN PROMPT -->

Build **UCXP Messenger**, a production-grade private messenger with an isolated
teams product. Stack: Next.js 16 (App Router, TypeScript), PostgreSQL through
Prisma 6, Tailwind. It must run as a single process on **one port** (7860) so it
works on a single-port host, and it must also run on Render, Railway, Vercel,
Fly.io and plain Docker without code changes.

## Hard requirements

1. **Persistence lives in PostgreSQL only.** No SQLite file, no writes to the
   container filesystem for user data. A redeploy must not lose an account, a
   conversation or a message. Attachments go to object storage or are stored
   inline in the database, never on disk.
2. **Two connection strings.** `DATABASE_URL` for runtime queries (pooled, port
   6543 on Supabase), `DIRECT_URL` for migrations (direct, port 5432). Both are
   server-only. Never expose either to the browser.
3. **Public values are not secrets.** `NEXT_PUBLIC_SUPABASE_URL` and
   `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` are browser-safe. A database password
   or service-role key must never appear in client code, `NEXT_PUBLIC_*`, logs or
   the repository.
4. **Row-level security on every table**, deny by default. No client role may
   read a password hash or a session token. The `anon` role gets no table grants
   at all. Policies key off verified identity helpers, not a client-supplied id.
5. **Versioned migrations only.** Never `prisma db push` against a real
   database. Migrations are applied by `prisma migrate deploy`.
6. **Honest copy.** Do not claim end-to-end encryption, an audit, or Signal-level
   security unless the implementation and its tests back it up. Where a channel
   is encrypted at rest rather than end-to-end, say so on the page that describes
   it.

## Identity model

Two deliberately separate universes:

- **Personal accounts** — username + password, sessions in PostgreSQL, cookie
  `erkama_session` (HttpOnly, SameSite=Lax, Secure in production).
- **Team accounts** — handle format `username@team` (e.g. `alex@acme`). A team is
  created with exactly one manager (the creator). Only that manager can invite,
  approve, reset credentials, deactivate, remove members and change team
  retention/security settings. The manager cannot be duplicated: enforce one
  manager per team in the schema (unique partial index) *and* in the policy layer
  *and* in the API.

A personal account must never resolve inside a team, and a team member must
never resolve in the consumer surface. Test both directions.

## Pages

- `/` — public landing page. 3D perspective card/device tilt driven by scroll,
  layered parallax, interactive product mockups, `prefers-reduced-motion`
  fallback that disables transforms. Four CTAs: Sign In, Sign Up, Sign In for
  Teams, Sign Up for Teams. Authenticated visitors go to `/chat` (personal) or
  the team console (team).
- `/signin`, `/signup` — personal auth.
- `/team/signin`, `/team/signup` — team auth, visually distinct (violet), with
  the `username@team` field and a note that only the manager provisions members.
- `/chat` — the messenger. Redirect anonymous visitors to `/signin` at the edge
  (cookie presence check in middleware; authorization still happens server-side).
- `/app` — team workspace surface.
- `/about`, `/privacy`, `/terms`, `/security`, `/status`, `/investors`,
  `/changelog`, `/press` — real content, not placeholders. `/security` states
  mechanisms *and* limits. `/status` renders a live probe.

## Messenger features

Direct and group conversations; messages encrypted on the device for personal
chats (state the threat model); reply threads; emoji reactions; toggleable read
receipts; typing indicators scoped to private channels; disappearing messages
with a per-conversation TTL; active session list with one-click revocation;
client-side encrypted export/backup.

Prevent duplicate sends: optimistic message id, server idempotency on
`(conversationId, clientMessageId)`. Dispose realtime subscriptions on unmount
and on conversation switch; never leave two listeners on one channel.

## API contract

- `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`,
  `GET /api/auth/session`.
- `GET/POST /api/conversations`, `GET/POST /api/conversations/:id/messages`.
- `DELETE /api/account` — removes the account and everything owned by it, and
  deactivates the linked team membership.
- `GET /api/health` — returns `{status, checks:{app,database,schema}, config,
  storage}` with `Cache-Control: no-store`. `schema` is only `ok` when the tables
  the build expects exist.
- Unknown `/api/*` paths answer JSON `{"error":"NOT FOUND"}` with 404, never HTML.

Every data route authenticates, then authorizes per row. A non-member must get
404 (not 403) for someone else's conversation, so ids cannot be enumerated.

## Deployment

- `Dockerfile` (multi-stage, `output: 'standalone'`, non-root), `docker-compose.yml`
  with a Postgres service, `render.yaml` Blueprint that provisions Postgres and
  generates its own secrets, `railway.toml`, `vercel.json`, `fly.toml`.
- `.env.example` listing every variable with a comment and no values.
- Build and start: `npm ci && prisma generate && next build` then
  `node scripts/serve.mjs` (gateway on `$PORT`, proxies to the Next server).
- Health check `/api/health` on every platform config.
- Document that free tiers sleep and that free databases expire.

## Definition of done

- `npm run build` exits 0; `prisma validate` passes.
- A fresh empty database plus a boot with `UCXP_AUTO_MIGRATE=1` results in
  `/api/health` reporting `{status:"ok", checks:{app:"ok",database:"ok",schema:"ok"}}`.
- Tests cover: registration and profile creation, account deletion, two-user
  isolation, `username@team` authentication, tenant isolation, single-manager
  enforcement, member-only conversation access, sender identity, disappearing
  messages, and a refusal for `anon` at the privilege layer.
- README documents env-var names, setup locations, deployment per host, the
  migration procedure, privacy limits and test results.

<!-- END PROMPT -->

## Why this exists

The z.ai Spaces deployment path needs a GitHub-connected build on a single port,
and the daily quota can block it. This prompt lets the same product be stood up
in a fresh Bolt project when the Space is unavailable. It is not a substitute for
this repository: the migrations, the policies and the tests here are the part
that makes the claims true.
