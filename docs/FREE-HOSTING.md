# Ten hosts that deploy this repo from GitHub without a card

Every option below deploys straight from a GitHub repository. None is described
here as "no card required" on my authority alone — signup terms change quietly
and often — so each entry says what I am confident about, what this app needs
from it, and what to check before you commit.

## What this app needs from a host

| Requirement | Why | Consequence if missing |
| --- | --- | --- |
| Docker or Node 20+ runtime | `next build` produces `output: 'standalone'` | Static-only hosts cannot run the API routes |
| One public HTTP port | The image serves the app and `mini-services/erkama-realtime` | Hosts that require two ports need the relay split out |
| `DATABASE_URL` + `DIRECT_URL` | Pooled runtime queries, direct migrations | Serverless hosts must use the port-6543 pooler |
| No writable disk | Uploads go to Supabase Storage, data to Postgres | Nothing breaks when the filesystem is wiped |
| WebSocket support | Realtime updates via socket.io | Serverless hosts need an external relay |

If a host satisfies the last row, it can run the whole product as-is. If it does
not, the app still works — it falls back to polling — but live typing and
instant delivery degrade.

## The ten

1. **Render** — `render.yaml` is in the repo, so a Blueprint deploy is one click.
   Free web services sleep after inactivity and free Postgres instances expire,
   which is why the blueprint points at Supabase instead of Render Postgres.
   WebSockets work. Check: whether a card is requested for the free instance type.

2. **Hugging Face Spaces (Docker)** — the closest fit to this repo's
   constraints: a Space exposes exactly one port, and `7860` is the documented
   default, which is what this app already uses. Deploys from a GitHub repo with
   a `Dockerfile`. Check: Space visibility rules (public by default) and whether
   the free CPU tier is enough for the relay plus Next.

3. **Vercel (Hobby)** — zero-config for Next.js and the fastest path to a live
   URL. Serverless functions cannot host the socket.io relay, so either drop the
   relay or move it to a separate always-on process. Must use the pooled
   `DATABASE_URL`. Check: Hobby plan's commercial-use and function-duration
   limits.

4. **Netlify** — supports Next.js App Router through its runtime; GitHub deploys
   are first-class. Same serverless caveat as Vercel, and long-running API
   handlers can hit function timeouts. Check: current Next.js runtime feature
   coverage before relying on middleware behaviour.

5. **Cloudflare Workers / Pages** — the repo already carries an OpenNext build
   (`npm run build:cf`). Workers are not Node, so Prisma needs an HTTP or
   Hyperdrive driver, and the relay would need Durable Objects. Check: whether
   your Prisma adapter path is supported before investing.

6. **Koyeb** — Docker or buildpack deploys from GitHub, with a free instance
   type that has historically not required a card. Check: current free-tier
   sleep policy and whether card verification is now required.

7. **Zeabur** — GitHub deploy with automatic Dockerfile detection and a free
   tier aimed at small projects. Check: region availability and the free plan's
   resource ceiling.

8. **Back4App Containers** — free container hosting with GitHub integration and
   a Dockerfile-based build. Check: cold-start behaviour and the free plan's
   monthly uptime cap.

9. **Codesphere** — cloud dev environments that also serve production workloads,
   with GitHub sync and a free community tier. Check: whether the free tier
   includes an always-on public URL.

10. **z.ai Spaces** — where this repo is configured to run today: a single port,
    a landing page, GitHub-connected, no card. It is on the list because it is
    the deployment you already have; the current edge error is diagnosed in
    `docs/OPERATIONS.md`.

## Explicitly not on the list

- **Fly.io** — asks for a card at signup.
- **Railway** — trial credit, then a paid plan.
- **Oracle Cloud Always Free** — free forever, card required for identity.
- **Google Cloud Run / AWS / Azure free tiers** — card required.
- **Supabase** — free Postgres, not an app host. It is the database for every
  option above, not a replacement for one.

## Picking one

- Want the whole product, including the relay, on one free box: **Hugging Face
  Spaces** or **Render**.
- Want the fastest possible URL and can live without the relay: **Vercel**.
- Want the cheapest path to "it is live and I can show someone": **z.ai Spaces**,
  which is already wired up.

Whatever you pick, the environment variables are the same names listed in
`.env.example`; only the host's UI for entering them changes.
