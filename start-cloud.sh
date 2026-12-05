#!/usr/bin/env bash
set -eu
case "${SOL_EMBEDDED_PROVIDER:-0}" in
  1)
    test "${SOL_PROVIDER_AUTHORIZED:-0}" = 1 || { echo 'Embedded provider requires verified deployment authorization.' >&2; exit 1; }
    : "${MBW_PASSWORD:?Set the internal provider password}"
    export MBW_ADDR=127.0.0.1:8787 MOVIEBOX_ORIGIN=http://127.0.0.1:8787
    export MOVIEBOX_PASSWORD="$MBW_PASSWORD"
    moviebox-web &
    provider=$!
    node server.mjs &
    sol=$!
    cleanup() {
      kill "$provider" "$sol" 2>/dev/null || true
      wait "$provider" "$sol" 2>/dev/null || true
    }
    trap cleanup EXIT
    trap 'exit 143' TERM INT
    wait -n "$provider" "$sol"
    ;;
  *) exec node server.mjs ;;
esac
