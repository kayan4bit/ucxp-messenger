#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP_ROOT="$(mktemp -d)"
trap 'rm -rf "$TMP_ROOT"' EXIT

PROJECT="$TMP_ROOT/project"
BUILD="$TMP_ROOT/build"
mkdir -p "$PROJECT/prisma/migrations/20261220170000_postgresql_initial"
printf '%s\n' 'SELECT 1;' > "$PROJECT/prisma/migrations/20261220170000_postgresql_initial/migration.sql"

PROJECT_DIR="$PROJECT" BUILD_DIR="$BUILD" \
    bash "$ROOT/.zscripts/database-runtime-build.sh"

test -f "$BUILD/next-service-dist/prisma/migrations/20261220170000_postgresql_initial/migration.sql"
test ! -e "$BUILD/db"
echo "database migration packaging passed"
