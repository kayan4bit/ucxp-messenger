#!/bin/bash

set -euo pipefail

PROJECT_DIR="${PROJECT_DIR:-/home/z/my-project}"
BUILD_DIR="${BUILD_DIR:?BUILD_DIR is required}"

if [ ! -d "$PROJECT_DIR/prisma/migrations" ]; then
    echo "ERROR: Prisma migrations are missing from the project" >&2
    exit 1
fi

mkdir -p "$BUILD_DIR/next-service-dist/prisma"
cp -a "$PROJECT_DIR/prisma/." "$BUILD_DIR/next-service-dist/prisma/"
echo "Packaged Prisma migration files. Apply migrations separately before deployment."
