# UCXP MESSENGER — production image (Next.js app + realtime service)
# Target hardware: HP ProLiant MicroServer (x86-64) — works on any Debian/Ubuntu/OMV host.
#
# Build:  docker build -t ucxp-messenger .
# Supabase PostgreSQL stores canonical records. Mount ./db only for local
# recovery mirrors and encrypted large-upload files.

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
RUN DATABASE_URL=postgresql://localhost:5432/ucxp \
    DIRECT_URL=postgresql://localhost:5432/ucxp bun run build

# ── realtime mini-service deps ───────────────────────────────
WORKDIR /app/mini-services/erkama-realtime
COPY mini-services/erkama-realtime/package.json ./
RUN bun install --frozen-lockfile || bun install

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV NEXT_TELEMETRY_DISABLED=1
EXPOSE 3000

# Readiness probe used by Docker, Fly, Koyeb, Coolify and compose.
HEALTHCHECK --interval=30s --timeout=5s --start-period=25s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health >/dev/null 2>&1 || exit 1

# Startup: standalone Next.js. The realtime service runs as a separate compose
# service. Apply Prisma migrations separately before deploying the app.
CMD ["bun", ".next/standalone/server.js"]
