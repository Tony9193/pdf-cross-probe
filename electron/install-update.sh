#!/bin/sh
set -eu

if [ "${1:-}" = "--launch" ]; then
  JOURNAL="${2:-}"
  HELPER="$0"
  WORK_DIR=$(CDPATH= cd -- "$(dirname -- "$JOURNAL")" && pwd)
  HELPER_DIR=$(CDPATH= cd -- "$(dirname -- "$HELPER")" && pwd)
  if [ "$HELPER_DIR" != "$WORK_DIR" ] || [ "$(basename -- "$HELPER")" != "install-update.sh" ] || [ "$(basename -- "$JOURNAL")" != "transaction.json" ]; then
    echo "Invalid update launcher" >&2
    exit 1
  fi
  nohup /bin/sh "$WORK_DIR/install-update.sh" "$WORK_DIR/transaction.json" </dev/null >/dev/null 2>&1 &
  exit 0
fi

JOURNAL="${1:-}"
WORK_DIR=$(CDPATH= cd -- "$(dirname -- "$JOURNAL")" && pwd)
ENV_FILE="$WORK_DIR/transaction.env"
if [ "$(basename -- "$JOURNAL")" != "transaction.json" ] || [ ! -f "$JOURNAL" ] || [ ! -f "$ENV_FILE" ]; then
  echo "Invalid update transaction" >&2
  exit 1
fi

# shellcheck disable=SC1090
. "$ENV_FILE"

if [ "${TX_SCHEMA:-}" != "1" ] || [ -z "${TX_TOKEN:-}" ] || [ -z "${TX_TARGET:-}" ] || [ -z "${TX_STAGE:-}" ] || [ "$TX_TARGET" = "/" ]; then
  echo "Invalid update transaction fields" >&2
  exit 1
fi

CHILD_PID=""

json_escape() {
  printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'
}

write_state() {
  PHASE="$1"
  MSG=$(json_escape "${2:-}")
  CLEANUP="${3:-}"
  EXTRA=""
  if [ -n "$CHILD_PID" ]; then
    EXTRA=",\"pid\":$CHILD_PID"
  fi
  if [ "$CLEANUP" = "true" ] || [ "$CLEANUP" = "false" ]; then
    EXTRA="$EXTRA,\"cleanupComplete\":$CLEANUP"
  fi
  TMP_STATUS="$TX_STATUS.tmp.$$"
  printf '{"phase":"%s","token":"%s","version":"%s","message":"%s","helperPid":%d%s}\n' \
    "$PHASE" "$TX_TOKEN" "$TX_VERSION" "$MSG" "$$" "$EXTRA" > "$TMP_STATUS"
  mv -f "$TMP_STATUS" "$TX_STATUS"
}

start_viewer() {
  CHECK_HEALTH="$1"
  BIN_PATH="$TX_TARGET/$TX_EXEC_REL"
  unset ELECTRON_RUN_AS_NODE || true
  if [ "$CHECK_HEALTH" = "true" ]; then
    nohup "$BIN_PATH" "--user-data-dir=$TX_USER_DATA" "--update-health=$TX_HEALTH" "--update-token=$TX_TOKEN" </dev/null >/dev/null 2>&1 &
  else
    nohup "$BIN_PATH" "--user-data-dir=$TX_USER_DATA" </dev/null >/dev/null 2>&1 &
  fi
  CHILD_PID=$!
}

clean_temp_dirs() {
  CLEAN_OK="true"
  if [ -e "$TX_FAILED" ]; then
    rm -rf -- "$TX_FAILED" || CLEAN_OK="false"
  fi
  if [ -e "$TX_STAGE" ]; then
    rm -rf -- "$TX_STAGE" || CLEAN_OK="false"
  fi
  printf '%s' "$CLEAN_OK"
}

preserve_local_files() {
  SRC_DIR="$1"
  REL_PREFIX="$2"
  for ENTRY in "$SRC_DIR"/* "$SRC_DIR"/.*; do
    BASE=$(basename -- "$ENTRY")
    if [ "$BASE" = "." ] || [ "$BASE" = ".." ]; then
      continue
    fi
    if [ ! -e "$ENTRY" ] && [ ! -L "$ENTRY" ]; then
      continue
    fi
    if [ -L "$ENTRY" ]; then
      return 1
    fi
    REL_PATH="${REL_PREFIX:+$REL_PREFIX/}$BASE"
    if [ -d "$ENTRY" ]; then
      if grep -Fqx -- "$REL_PATH" "$WORK_DIR/manifest-files.list" 2>/dev/null; then
        return 1
      fi
      preserve_local_files "$ENTRY" "$REL_PATH" || return 1
    else
      if ! grep -Fqx -- "$REL_PATH" "$WORK_DIR/manifest-files.list" 2>/dev/null && \
         ! grep -Fqx -- "$REL_PATH" "$WORK_DIR/previous-files.list" 2>/dev/null; then
        DEST_PATH="$TX_STAGE/$REL_PATH"
        if [ -e "$DEST_PATH" ] || [ -L "$DEST_PATH" ]; then
          return 1
        fi
        mkdir -p -- "$(dirname -- "$DEST_PATH")"
        cp -p -- "$ENTRY" "$DEST_PATH"
      fi
    fi
  done
  return 0
}

rollback_and_exit() {
  REASON="$1"
  if [ -n "$CHILD_PID" ] && kill -0 "$CHILD_PID" 2>/dev/null; then
    kill "$CHILD_PID" 2>/dev/null || true
    sleep 1
    kill -9 "$CHILD_PID" 2>/dev/null || true
  fi
  CHILD_PID=""
  RESTORED="false"
  if [ -e "$TX_BACKUP" ]; then
    if [ -e "$TX_TARGET" ]; then
      mv -- "$TX_TARGET" "$TX_FAILED" 2>/dev/null || true
    fi
    mv -- "$TX_BACKUP" "$TX_TARGET" 2>/dev/null || true
  fi
  if [ -x "$TX_TARGET/$TX_EXEC_REL" ]; then
    start_viewer "false" || true
    RESTORED="true"
  fi
  if [ "$RESTORED" != "true" ]; then
    write_state "recovery-needed" "Restore the preserved backup directory before retrying"
    exit 0
  fi
  CLEAN_DONE=$(clean_temp_dirs)
  if [ "$CLEAN_DONE" = "true" ]; then
    write_state "rolled-back" "$REASON" "true"
  else
    write_state "rolled-back" "$REASON (temporary files remain)" "false"
  fi
  exit 0
}

if [ -e "$TX_BACKUP" ]; then
  if [ -f "$TX_STATUS" ] && grep -Fq '"phase":"installed"' "$TX_STATUS" 2>/dev/null; then
    exit 0
  fi
  rollback_and_exit "Interrupted update restored from transaction backup"
fi

write_state "waiting"

if [ -n "${TX_OLD_PID:-}" ] && [ "$TX_OLD_PID" -gt 0 ] 2>/dev/null; then
  WAIT_TICKS=0
  while kill -0 "$TX_OLD_PID" 2>/dev/null; do
    WAIT_TICKS=$((WAIT_TICKS + 1))
    if [ "$WAIT_TICKS" -ge 300 ]; then
      rollback_and_exit "Update failed; old application restored"
    fi
    sleep 0.2
  done
fi

if [ "$TX_PLATFORM" = "linux" ]; then
  preserve_local_files "$TX_TARGET" "" || rollback_and_exit "Update failed; old application restored"
fi

write_state "backing-up"
mv -- "$TX_TARGET" "$TX_BACKUP" || rollback_and_exit "Update failed; old application restored"
write_state "backed-up"

if [ "$TX_PLATFORM" = "darwin" ]; then
  mv -- "$TX_STAGE/PDF Cross Probe.app" "$TX_TARGET" || rollback_and_exit "Update failed; old application restored"
  rm -rf -- "$TX_STAGE" 2>/dev/null || true
else
  mv -- "$TX_STAGE" "$TX_TARGET" || rollback_and_exit "Update failed; old application restored"
fi

write_state "starting"
if [ ! -x "$TX_TARGET/$TX_EXEC_REL" ]; then
  chmod +x "$TX_TARGET/$TX_EXEC_REL" 2>/dev/null || true
fi
start_viewer "true" || rollback_and_exit "Update failed; old application restored"

HEALTH_TICKS=0
HEALTHY="false"
while [ "$HEALTH_TICKS" -lt 225 ]; do
  if [ -f "$TX_HEALTH" ] && \
     grep -Fq "\"token\":\"$TX_TOKEN\"" "$TX_HEALTH" 2>/dev/null && \
     grep -Fq "\"version\":\"$TX_VERSION\"" "$TX_HEALTH" 2>/dev/null; then
    HEALTHY="true"
    break
  fi
  if ! kill -0 "$CHILD_PID" 2>/dev/null; then
    break
  fi
  HEALTH_TICKS=$((HEALTH_TICKS + 1))
  sleep 0.2
done

if [ "$HEALTHY" != "true" ]; then
  rollback_and_exit "Update failed; old application restored"
fi

write_state "installed"
rm -rf -- "$TX_BACKUP" 2>/dev/null || true
rm -f -- "$WORK_DIR/update.zip" 2>/dev/null || true
