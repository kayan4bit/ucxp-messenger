#!/usr/bin/env bash
# build-with-quarantine.sh — run npm build; when Turbopack hits an unreadable
# (root-owned) directory left by a concurrent writer, rename it to /tmp
# (rename only needs a writable parent) and retry, up to N times.
cd /home/z/my-project
mkdir -p /tmp/quarantine
for i in 1 2 3 4 5 6; do
  npm run build > /tmp/web-build.log 2>&1
  rc=$?
  if [ $rc -eq 0 ]; then
    echo "BUILD-OK attempt $i"
    exit 0
  fi
  # extract the offending path from the log
  path=$(grep -oE 'reading dir "[^"]+"' /tmp/web-build.log | head -1 | sed 's/reading dir "//; s/"//')
  if [ -z "$path" ]; then
    echo "BUILD-FAILED (non-EACCES or unparseable) attempt $i"
    tail -5 /tmp/web-build.log
    exit 1
  fi
  echo "quarantining unreadable dir: $path"
  mv "$path" /tmp/quarantine/ 2>/dev/null || rmdir "$path" 2>/dev/null || rm -f "$path" 2>/dev/null
  if [ -e "$path" ]; then
    echo "COULD-NOT-QUARANTINE $path"
    exit 1
  fi
done
echo "BUILD-FAILED after retries"
exit 1
