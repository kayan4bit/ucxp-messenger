#!/usr/bin/env bash
# UCXP Messenger dev-server watchdog.
# Keeps `next dev -p 3000` alive inside the sandbox. The Linux OOM killer
# occasionally reaps next-server (4GB container); this watchdog detects a
# dead upstream and restarts it cleanly. It NEVER spawns a duplicate:
#   - a running next process is left alone (even while compiling);
#   - a restart only happens when no next dev process exists;
#   - before restarting it clears stale wrapper processes.
# ALSO supervises the live→workspace auto-sync daemon (auto-sync-live.mjs):
# every live signup lands in the workspace DB within a minute, so a
# redeploy can never wipe an account made on the live site.
LOG=/home/z/my-project/watchdog.log

log() { echo "[watchdog $(date '+%m-%d %H:%M:%S')] $*" >> "$LOG"; }

cd /home/z/my-project || exit 1

# SINGLE-INSTANCE GUARD (audit 6-c #8): pgrep checks race; two watchdogs
# would supervise two auto-sync daemons into concurrent DB merges. flock
# is exclusive for the whole lifetime of this loop.
exec 9>/home/z/my-project/db/sync/watchdog.lock
if ! flock -n 9; then
  # LIFETIME-LOCK WEDGE DIAGNOSTIC (observed 2026-11-23): a previous
  # watchdog's CHILD (auto-sync daemon or a dev-server restart) can inherit
  # fd 9 across fork/exec and keep the flock alive after the watchdog dies.
  # Every spawn below closes fd 9 for its child (9>&-) so this can never
  # wedge the post again; the log line makes any residual wedge visible.
  log "watchdog.lock held by a non-watchdog process — exiting"
  exit 0
fi

start_auto_sync() {
  log "no auto-sync daemon -> starting git-autosync.mjs (vault git mirror)"
  # 9>&- is CRITICAL: without it the daemon inherits THIS watchdog's lock fd
  # and keeps the flock alive after the watchdog dies — permanently wedging
  # every future watchdog start (observed live 2026-11-23).
  setsid nohup node scripts/git-autosync.mjs 9>&- </dev/null >> .zscripts/auto-sync-live.log 2>&1 &
}

fails=0
while true; do
  # Defensive perms (audit 6-c #9): the platform file-sync has been seen
  # reverting secret file modes — re-tighten every cycle (idempotent).
  chmod 700 /home/z/my-project/db/sync 2>/dev/null
  chmod 600 /home/z/my-project/db/sync/sync-token /home/z/my-project/db/sync/vapid.json 2>/dev/null

  # 0) Auto-sync daemon supervision — a live signup must ALWAYS be pulled
  #    into the workspace vault (durability loop). Restart when absent.
  #    (pgrep must match what start_auto_sync actually launches.)
  if ! pgrep -f "git-autosync.mjs" >/dev/null 2>&1; then
    start_auto_sync
  fi

  # 0b) Vault-bridge supervision — the GitHub REST connector against the
  #     dedicated `vault` branch (bidirectional: local vault writes reach
  #     GitHub in seconds, remote vault commits land here in seconds). Same
  #     fd discipline as start_auto_sync (9>&- keeps the lock fd out).
  if [ -f /home/z/my-project/.vault-remote.json ] && ! pgrep -f "vault-bridge.mjs" >/dev/null 2>&1; then
    log "no vault-bridge daemon -> starting (encrypted vault <-> GitHub 'vault' branch)"
    setsid nohup node scripts/vault-bridge.mjs 9>&- </dev/null >> .zscripts/vault-bridge.log 2>&1 &
  fi

  # 1) Is the HTTP upstream responding at all? (any code = alive)
  code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 6 http://127.0.0.1:3000/ 2>/dev/null)
  if [ "$code" != "000" ]; then
    fails=0
  else
    fails=$((fails+1))
  fi

  # 2) Only act when there is no live next dev process AND the port is dead.
  if pgrep -f "next dev -p 3000" >/dev/null 2>&1; then
    # A next dev process (or its bash wrapper) exists. If the port has been
    # dead for a long window the process is hung/zombie: clear it.
    if [ "$fails" -ge 8 ]; then
      log "hung process detected ($fails consecutive dead ports) -> killing stale tree"
      pkill -f "next dev -p 3000" >/dev/null 2>&1
      sleep 2
      fails=0
    fi
  else
    # No process at all -> restart.
    log "no next dev process (port code=$code) -> starting dev server"
    pkill -f "next dev -p 3000" >/dev/null 2>&1
    sleep 1
    # 9>&-: never leak the watchdog lock fd into the dev-server tree
    # (same wedge class as the auto-sync spawn above).
    setsid nohup bun run dev 9>&- </dev/null >/dev/null 2>&1 &
    fails=0
  fi

  # Keep the log small.
  if [ -f "$LOG" ] && [ "$(stat -c %s "$LOG")" -gt 200000 ]; then
    tail -100 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"
  fi
  sleep 15
done
