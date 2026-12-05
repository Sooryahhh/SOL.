#!/usr/bin/env bash
set -eu
: "${SOL_ACCESS_PASSWORD:?Set SOL_ACCESS_PASSWORD before starting the hosted service}"
exec node server.mjs
