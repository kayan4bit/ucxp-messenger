# Environment and credentials

Every value below is read from the process environment first. `src/lib/db.ts` falls back to a
project-root `.env` file (never `.env.local`, never a committed file) so a single-port host can boot
with nothing but that file. Platform dashboards always win.

**No secret is committed.** `.env`, `.env.local` and `.env.*` are gitignored (`.gitignore:33,79`).
FILE-FIRST STORAGE: the app runs on a local SQLite file + the JSONC vault (data/).
No external database and no Supabase identifiers exist anymore.
`next.config.ts` as build-time defaults because they are shipped to every browser anyway.

## Values

| Name | Secret? | Where it comes from | Where it is used |
| --- | --- | --- | --- |
| `DATABASE_URL` | optional | unset → defaults to the local SQLite file (`db/custom.db`); a `postgres://` value is deliberately ignored | Prisma at runtime |
| `DIRECT_URL` | **yes** | Same page → Direct connection (port 5432) | `prisma migrate`, `prisma db pull` |
| `UCXP_SYNC_TOKEN` | **yes** | generated once, shared by app + relay | `/api/internal/*` operator endpoints |
| `UCXP_REVOKE_TOKEN` | **yes** | generated once | relay revoke control channel |
| `UCXP_AT_REST_KEY` | **yes** | generated once; **must never change** after the first write | column-level encryption of vaulted data |

Generate the three `UCXP_*` secrets once per deployment with
`openssl rand -base64 48` and keep them identical across app and relay. Rotating
`UCXP_AT_REST_KEY` makes existing vaulted rows undecryptable — treat it as permanent.

Local checkout: the working `.env` on the demo machine carries `DATABASE_URL`, `DIRECT_URL`,
`UCXP_REVOKE_TOKEN` and the two public keys. It is not in git; copy it into the host's secret panel
(or recreate it from the table above) when you deploy.

## Per-host setup

All hosts need the same variable **names**; only the start command differs.

| Host | Build command | Start command | Notes |
| --- | --- | --- | --- |
| Render | `npm ci && npm run build` | `node scripts/serve.mjs` | free instance sleeps after 15 min idle; disk is ephemeral — nothing sensitive is written to it |
| Railway | `npm ci && npm run build` | `node scripts/serve.mjs` | attach a volume for `db/` + `data/`, or rely on the vault git mirror |
| Vercel | `next build` | platform | no long-lived relay — realtime falls back to polling; set `DIRECT_URL` only for CI migrations |
| Fly.io | `npm ci && npm run build` | `node scripts/serve.mjs` | `fly.toml` sets `internal_port = 7860`; scale to zero keeps the relay cold |
| Docker / Coolify / self-host | `docker build` | `docker compose up` | single container, port 7860, healthcheck on `/api/health` |

`scripts/serve.mjs` binds `PORT || 7860`, starts the Next standalone server on `UCXP_APP_PORT ||
3000`, then the realtime relay on `UCXP_REALTIME_PORT || 3005`, and proxies `?XTransformPort=3005`
socket traffic to it. It also passes `UCXP_APP_ORIGIN` to the relay so socket authentication and
presence pushes hit the app on the port it actually chose — without that, a host that overrides the
app port leaves every client showing REALTIME OFFLINE.

## Migration procedure

```bash
npx prisma validate                 # schema is well-formed
npx prisma migrate status           # what is applied vs. pending
npx prisma migrate deploy           # apply pending migrations to DIRECT_URL
```

Never run `prisma db push` against production. Apply migrations from a machine (or CI step) that
holds `DIRECT_URL`, before rolling the new app image — this repository intentionally does **not**
run migrations on container start, so a rolling deploy cannot half-migrate a database.

## Redacted secret scan

```bash
grep -rIn --exclude-dir={node_modules,.git,.next} -E "sb_secret_|service_role|postgres(ql)?://[^ ]*:[^ @]{8,}@" . | grep -v "YOUR-DATABASE-PASSWORD"
```

Expected output: only the `postgres://…:…@` template in docs, never a real password.
