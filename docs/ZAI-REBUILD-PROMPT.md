# Rebuilding the z.ai Space

The Space is a build-and-start pipeline over this repository. When it answers
*"there was a problem deploying the code"* it has failed before a request reaches
Next.js, so the fix is always in one of the four things below.

## 1. Paste this prompt into the z.ai generation page

> Rebuild this project from the `main` branch of `kayan4bit/ucxp-messenger`
> without changing any source file.
>
> Build: `bun install && bun run build` (the repository's `build` script already
> runs `prisma generate`, the asset setup, `next build`, and the standalone
> prune). Start: `sh .zscripts/start.sh`, which launches the Next standalone
> server on port 3000 with `HOSTNAME=0.0.0.0`, then the `erkama-realtime` relay
> on 3005, then Caddy on port 81.
>
> Before building, make sure these runtime variables exist in the Space secrets:
> `DATABASE_URL`, `DIRECT_URL`, `UCXP_AT_REST_KEY`, `NEXT_PUBLIC_SUPABASE_URL`,
> `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`. Do not print their values in the build
> log.
>
> After the build, confirm `.next/standalone/server.js` exists in the package.
> After the start, confirm `GET /api/health` returns `{"status":"ok"}`.

## 2. The five variables, and where each one comes from

| Name | Value source | Notes |
| --- | --- | --- |
| `DATABASE_URL` | Supabase → Project Settings → Database → Connection pooling | port **6543**, user `postgres.<ref>` |
| `DIRECT_URL` | same panel, "Direct connection" or the session pooler | port **5432**, used only by migrations |
| `UCXP_AT_REST_KEY` | generate once, keep it | 32+ random chars, encrypts the at-rest mirror |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://<ref>.supabase.co` | public |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_...` | public |

For this project the pooler host is `aws-1-eu-west-1.pooler.supabase.com` — that
was determined by probing, because the dashboard's "direct" hostname
`db.<ref>.supabase.co` does not resolve from every network.

**The database password must be pasted into the Space's secret store by the
owner.** It is deliberately not in this repository: a committed password is
readable by anyone who can read the repository, it survives in git history after
deletion, and it would give every future contributor full write access to
production data. The owner's local copy lives in an untracked `.env.local`.

## 3. What the build does, and what can fail

```
bun install            → postinstall runs `prisma generate` (no database needed)
bun run build          → prisma generate, asset setup, next build, standalone prune
```

- `next build` peaks near 1.5 GB. A 512 MB builder is killed and reports a
  generic failure; set `NODE_OPTIONS=--max-old-space-size=1536` or raise the
  builder memory.
- `prisma generate` needs no database, so a build never fails for a missing
  `DATABASE_URL`. `prisma validate` does need `DIRECT_URL`, and the build does
  not run it.
- The build guard in `.zscripts/build.sh` fails loudly if
  `output: "standalone"` is missing from `next.config.ts`. It is present.

## 4. What the start does

`.zscripts/start.sh` prefers `node server.js` and falls back to `bun` only when
`node` is absent, because Prisma's query engine and `@prisma/adapter-pg` resolve
their binaries through Node's module loader. It pins `HOSTNAME=0.0.0.0` so the
gateway can reach the app on localhost:3000, and it boots in degraded mode
rather than exiting when `DATABASE_URL` is missing — a live container that
reports the problem at `/api/health` is more useful than a dead one.

## 5. Checking it without the dashboard

```bash
curl -s https://ucxpmessenger.space-z.ai/api/health
```

- `{"status":"ok"}` — deployed and connected.
- `{"status":"degraded","checks":{"database":"error"}}` — the app is up but the
  database variables are wrong or the pooler is unreachable.
- The platform's own "problem deploying the code" page — the build or start step
  failed; read the build log.

## 6. If it keeps failing

The same commit runs unchanged on Render (`render.yaml`), Hugging Face Spaces
(single port, `7860` is the default here), and any Docker host. See
[FREE-HOSTING.md](FREE-HOSTING.md) and [ZAI-DEPLOY-DIAGNOSIS.md](ZAI-DEPLOY-DIAGNOSIS.md).
