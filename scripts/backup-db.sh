#!/usr/bin/env bash
# UCXP — local, offline-safe database backup.
# Runs a WAL checkpoint, then snapshots the DATABASE + sealed account snapshots
# into a timestamped folder on THIS machine (default: ./backups). Nothing is
# uploaded or served anywhere — this is a shell tool for the machine owner only.
#
# ISA-012: secrets are deliberately EXCLUDED from backups:
#   · db/.machine-key       — the at-rest seal key (store it separately!)
#   · db/sync/              — sync tokens
#   · db/uploads/           — transient upload scratch
# Sealed snapshots in db/accounts/ are useless without the at-rest key, which
# lives in UCXP_AT_REST_KEY or db/.machine-key. Back that key up separately
# in your secrets manager.
#
#   bash scripts/backup-db.sh [destination-dir]
set -euo pipefail
cd "$(dirname "$0")/.."

DEST="${1:-backups}"
STAMP="$(date +%Y%m%d-%H%M%S)"
OUT="$DEST/$STAMP"

echo "[backup] WAL checkpoint…"
node scripts/wal-checkpoint.mjs

umask 077
mkdir -p "$OUT"

echo "[backup] copying database + sealed account snapshots -> $OUT/"
for f in custom.db custom.db-wal custom.db-shm dev.db; do
  if [ -f "db/$f" ]; then
    cp -p "db/$f" "$OUT/"
  fi
done
if [ -d db/accounts ]; then
  cp -Rp db/accounts "$OUT/accounts"
fi
# Never copy secrets even if something added them to the list above.
rm -rf "$OUT/.machine-key" "$OUT/sync" "$OUT/uploads"
chmod -R go-rwx "$OUT" 2>/dev/null || true

# keep the last 30 backups, prune older ones
ls -1dt "$DEST"/*/ 2>/dev/null | tail -n +31 | while read -r old; do rm -rf "$old"; done

SIZE="$(du -sh "$OUT" | cut -f1)"
echo "[backup] done: $OUT ($SIZE)"
echo "[backup] note: .machine-key and sync tokens are NOT in this archive — keep them in your secret manager."
echo "[backup] to restore on another machine copy db/custom.db* + db/accounts and provide the same UCXP_AT_REST_KEY."
