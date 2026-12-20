# UCXP MESSENGER — production image (Next.js app + realtime service)
# Target hardware: HP ProLiant MicroServer (x86-64) — works on any Debian/Ubuntu/OMV host.
#
# Build:  docker build -t ucxp-messenger .
# The SQLite database lives OUTSIDE the image: mount ./db at /app/db so the
# database, account snapshots, entity mirrors and media uploads all persist
# across rebuilds and are directly readable on the host.

FROM oven/bun:1 AS base
WORKDIR /app

# ── deps ─────────────────────────────────────────────────────
COPY package.json bun.lock* ./
RUN bun install --frozen-lockfile || bun install

COPY prisma ./prisma
RUN bunx prisma generate

# ── build the standalone Next.js server ─────────────────────
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
# Placeholder DATABASE_URL — only needed for build-time evaluation.
# The REAL database path is provided at runtime via docker-compose.
ENV DATABASE_URL=file:/app/db/custom.db
RUN bun run build

# ── realtime mini-service deps ───────────────────────────────
WORKDIR /app/mini-services/erkama-realtime
COPY mini-services/erkama-realtime/package.json ./
RUN bun install --frozen-lockfile || bun install

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

# Startup: standalone Next.js (cwd = /app so process.cwd()/db resolves to the
# mounted volume). The realtime service runs as a separate compose service.
CMD ["bun", ".next/standalone/server.js"]
