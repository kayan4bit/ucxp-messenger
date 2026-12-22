#!/bin/sh
# UCXP Messenger — ZCode Sites entrypoint (single port).
# custom-server serves Next + proxies the realtime relay marker
# (?XTransformPort=3005) to the in-process relay child.
set -e
cd "$(dirname "$0")"
export NODE_ENV=production
export PORT="${PORT:-3000}"
export HOSTNAME=0.0.0.0
exec node custom-server.mjs
