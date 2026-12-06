#!/usr/bin/env bash
set -eu

case "${SOL_EMBEDDED_PROVIDER:-0}" in
  0) ;;
  1)
    if [[ "${SOL_PROVIDER_AUTHORIZED:-0}" != 1 ]]; then
      echo 'Embedded provider requires verified deployment authorization.' >&2
      exit 1
    fi
    : "${MBW_PASSWORD:?Set the internal provider password}"
    export MBW_ADDR=127.0.0.1:8787 MOVIEBOX_ORIGIN=http://127.0.0.1:8787
    export MOVIEBOX_PASSWORD="$MBW_PASSWORD"
    ;;
  *) echo 'Invalid embedded provider setting.' >&2; exit 1 ;;
esac
SOL_OMSS_TOKEN=$(node -p 'require("node:crypto").randomBytes(32).toString("hex")')
export SOL_OMSS_TOKEN

# Drain SOL while its media provider is still available. Bound each wait
# so an unresponsive child cannot exhaust Render's termination window.
stop_child() {
  local pid="$1"
  [[ -n "$pid" ]] || return 0
  kill -TERM "$pid" 2>/dev/null || return 0
  for ((i=0; i<80; i++)); do
    kill -0 "$pid" 2>/dev/null || break
    sleep 0.1
  done
  if kill -0 "$pid" 2>/dev/null; then
    echo 'Child exceeded shutdown deadline.' >&2
    kill -KILL "$pid" 2>/dev/null || true
  fi
  wait "$pid" 2>/dev/null || true
}
provider=''
sol=''
omss=''
cleanup() {
  trap '' TERM INT
  stop_child "$sol"
  stop_child "$provider"
  stop_child "$omss"
}
trap cleanup EXIT
trap 'exit 0' TERM INT
if [[ "${SOL_CINEPRO_ENABLED:-0}" == 1 && -n "${TMDB_API_KEY:-}" && "$TMDB_API_KEY" != your_tmdb_api_key_here ]]; then
  export SOL_CINEPRO_ACTIVE=1
  (cd /opt/cinepro && exec env HOST=127.0.0.1 PORT=8789 NODE_ENV=production CACHE_TYPE=memory \
    PUBLIC_URL=http://127.0.0.1:8789 CORS_ORIGIN=http://127.0.0.1:8789 \
    STREMIO_ADDON=false MCP_ENABLED=false /opt/cinepro/node dist/server.js) &
else
  export SOL_CINEPRO_ACTIVE=0
  if [[ -z "${TMDB_API_KEY:-}" || "$TMDB_API_KEY" == your_tmdb_api_key_here ]]; then
    export SOL_CINEPRO_BLOCKER=missing_tmdb_api_key
    echo 'Native CinePro Core is packaged but cannot start without TMDB_API_KEY.'
  else
    export SOL_CINEPRO_BLOCKER=disabled
  fi
  env -u TMDB_API_KEY node omss.mjs &
fi
omss=$!
children=("$omss")
if [[ "${SOL_EMBEDDED_PROVIDER:-0}" == 1 ]]; then
  env -u TMDB_API_KEY moviebox-web &
  provider=$!
  children+=("$provider")
fi
env -u TMDB_API_KEY node server.mjs &
sol=$!
status=0
wait -n "${children[@]}" "$sol" || status=$?
echo "A required service exited (status $status)." >&2
if [[ "$status" == 0 ]]; then exit 1; fi
exit "$status"
