#!/bin/sh
set -eu
unset ELECTRON_RUN_AS_NODE || true
SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
APP_BIN="$SCRIPT_DIR/pdf-cross-probe"
if [ ! -f "$APP_BIN" ]; then
  echo "pdf-cross-probe binary is missing. Extract or copy the complete folder first." >&2
  exit 1
fi
if [ ! -x "$APP_BIN" ]; then
  chmod +x "$APP_BIN" 2>/dev/null || true
fi
exec "$APP_BIN" "$@"
