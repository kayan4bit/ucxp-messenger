#!/usr/bin/env bash
# UCXP — local, offline-safe database backup.
# Runs a WAL checkpoint, then snapshots db/ into a timestamped folder on THIS
# machine (default: ./backups). Nothing is uploaded or served anywhere — this
# is a shell tool for the machine owner only.
#
#   bash scripts/backup-db.sh [destination-dir]
set -euo pipefail
cd "$(dirname "$0")/.."

DEST="${1:-backups}"
STAMP="$(date +%Y%m%d-%H%M%S)"

echo "[backup] WAL checkpoint…"
node scripts/wal-checkpoint.mjs

mkdir -p "$DEST/$STAMP"
echo "[backup] copying db/ -> $DEST/$STAMP/"
cp -r db/. "$DEST/$STAMP/"

# keep the last 30 backups, prune older ones
ls -1dt "$DEST"/*/ 2>/dev/null | tail -n +31 | while read -r old; do rm -rf "$old"; done

SIZE="$(du -sh "$DEST/$STAMP" | cut -f1)"
echo "[backup] done: $DEST/$STAMP ($SIZE)"
echo "[backup] to move to another machine: rsync -a \"$DEST/$STAMP/\" user@host:/path/ucxp-db-restore/"
