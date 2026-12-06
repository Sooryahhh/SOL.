#!/usr/bin/env bash
set -eu

case "${SOL_EMBEDDED_PROVIDER:-0}" in
  0) exec node server.mjs ;;
  1) ;;
  *) echo 'Invalid embedded provider setting.' >&2; exit 1 ;;
esac
if [[ "${SOL_PROVIDER_AUTHORIZED:-0}" != 1 ]]; then
  echo 'Embedded provider requires verified deployment authorization.' >&2
  exit 1
fi
: "${MBW_PASSWORD:?Set the internal provider password}"
export MBW_ADDR=127.0.0.1:8787 MOVIEBOX_ORIGIN=http://127.0.0.1:8787
export MOVIEBOX_PASSWORD="$MBW_PASSWORD"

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
cleanup() {
  trap '' TERM INT
  stop_child "$sol"
  stop_child "$provider"
}
trap cleanup EXIT
trap 'exit 0' TERM INT
moviebox-web &
provider=$!
node server.mjs &
sol=$!
status=0
wait -n "$provider" "$sol" || status=$?
echo "A required service exited (status $status)." >&2
if [[ "$status" == 0 ]]; then exit 1; fi
exit "$status"
