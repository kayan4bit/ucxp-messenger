# UCXP MESSENGER — single-container production image
#
# Runs BOTH processes behind one port so any single-port host works
# (z.ai Spaces, Hugging Face Spaces, Fly, Koyeb, Coolify, plain Docker):
#
#   :3000  Next.js standalone server
#   :3005  erkama-realtime (socket.io: presence, calls, typing)
#   :7860  scripts/serve.mjs gateway  ← the only exposed port
#
# Build:  docker build -t ucxp-messenger .
# Run:    docker run -p 7860:7860 ucxp-messenger
#
# FILE-FIRST: the E2EE JSONC vault (data/) is copied into the image
# and the embedded SQLite engine is rebuilt from it on boot — no
# external database, no required secrets.

# ── deps ─────────────────────────────────────────────────────
FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# ── build ────────────────────────────────────────────────────
FROM node:22-bookworm-slim AS builder
# Same libssl as the runtime, so `prisma generate` emits the matching engine.
RUN apt-get update -y \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
# A valid SQLite file URL is enough for `next build`; the app re-points
# DATABASE_URL at runtime anyway (src/lib/db.ts).
RUN DATABASE_URL="file:/tmp/build.db" \
    npx prisma generate && npm run build

# ── realtime relay deps (lean: socket.io + tsx only) ─────────
FROM node:22-bookworm-slim AS rt
WORKDIR /rt
RUN npm init -y >/dev/null 2>&1 \
 && npm install --omit=dev --no-audit --no-fund socket.io@^4.8.1 tsx@^4.23.16

# ── runtime ──────────────────────────────────────────────────
FROM node:22-bookworm-slim AS runner
# Prisma's query engine probes libssl; without openssl it warns and falls back
# to openssl-1.1.x, which fails outright on bookworm.
RUN apt-get update -y \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production \
    PORT=7860 \
    NEXT_TELEMETRY_DISABLED=1 \
    UCXP_APP_PORT=3000 \
    UCXP_REALTIME_PORT=3005

# .next/standalone already contains server.js, static assets and public/.
COPY --from=builder /app/.next/standalone ./
# Merges into the traced node_modules the standalone output already contains.
COPY --from=rt /rt/node_modules ./node_modules
COPY --from=builder /app/mini-services ./mini-services
COPY --from=builder /app/scripts ./scripts
COPY --from=builder /app/prisma ./prisma
# FILE-FIRST: the E2EE JSONC vault travels with the image; boot hydration
# rebuilds the query engine from it. Mount ./data over it on a host with
# a volume to keep new writes across redeploys.
COPY --from=builder /app/data ./data

EXPOSE 7860

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||7860)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Migrations are NOT run on boot: apply them deliberately (see docs/OPERATIONS.md).
CMD ["node", "scripts/serve.mjs"]
