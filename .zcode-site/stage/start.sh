#!/usr/bin/env bash
# ZCode Sites start.sh for UCXP Messenger (Next.js standalone).
# Runs in the foreground on 0.0.0.0:3000. Dependencies ship inside the
# package (linux x86-64); nothing is installed or built here.
#
# DEPLOY FIXES (2026-12-22):
# 1. The cloud unpacks the package to a READ-ONLY /app — any mkdir at
#    startup must be best-effort or `set -e` kills the script before the
#    server ever starts (the platform then reports a generic 500).
# 2. The Prisma runtime is self-contained: the generated client at
#    node_modules/.prisma/client carries its own copy of @prisma/client
#    and requires it by RELATIVE path, so the bundle never depends on
#    node_modules walking outside its own directory.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

export NODE_ENV=production
export PORT="${PORT:-3000}"
export HOST=0.0.0.0 HOSTNAME=0.0.0.0
export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=768}"
export DATA_DIR="${DATA_DIR:-/data}"
mkdir -p "$DATA_DIR" 2>/dev/null || true

exec node server.js
