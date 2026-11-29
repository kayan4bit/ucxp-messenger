#!/bin/bash

set -euo pipefail

PROJECT_DIR="${PROJECT_DIR:-/home/z/my-project}"
BUILD_DIR="${BUILD_DIR:?BUILD_DIR is required}"
SOURCE_DB_DIR="$PROJECT_DIR/db"
SOURCE_DB_PATH="$SOURCE_DB_DIR/custom.db"
TARGET_DB_DIR="$BUILD_DIR/db"
TARGET_DB_PATH="$TARGET_DB_DIR/custom.db"

mkdir -p "$TARGET_DB_DIR"

# ── LIVE DB CONNECTOR (final pull) ──────────────────────────
# The LAST possible moment before the database is frozen into the
# package: pull the live deployment's full state (all users, ledger
# chains, sessions, ciphertext messages, tiers) into the workspace
# db/. This closes the account-loss window to the FC rollout itself —
# any account that existed on live seconds before packaging ships in
# the package. Tombstone-aware: locally/live deleted accounts stay
# deleted. Non-fatal: an unreachable live site must not break builds.
(
    cd "$PROJECT_DIR"
    echo "🔄 Live DB connector: final pre-packaging pull..."
    if bun scripts/sync-live-db.mjs; then
        echo "✅ Live DB merged (final) — every live account ships in this package"
    else
        echo "⚠️  Live DB final pull failed — continuing with the workspace DB (earlier pull, if any, stands)"
    fi
)

if [ -f "$SOURCE_DB_PATH" ]; then
    echo "🗄️  复制 Preview 数据库到构建产物..."
    cp -a "$SOURCE_DB_DIR/." "$TARGET_DB_DIR/"
else
    echo "ℹ️  未找到 Preview 数据库 db/custom.db，将初始化空的生产数据库"
fi

echo "🗄️  同步构建产物中的数据库结构..."
(
    cd "$PROJECT_DIR"
    DATABASE_URL="file:$TARGET_DB_PATH" bun run db:push
)

if [ ! -f "$TARGET_DB_PATH" ]; then
    echo "❌ 数据库初始化命令执行成功，但未生成 $TARGET_DB_PATH"
    exit 1
fi

echo "✅ 构建产物数据库已准备完成"
ls -lah "$TARGET_DB_DIR"
