#!/bin/sh
set -e

ROOT=$(cd "$(dirname "$0")/.." && pwd)
OUT="$ROOT/dist/xation"

case "$(uname -s)" in
  MINGW*|MSYS*|CYGWIN*) BINARY=xation.exe ;;
  *) BINARY=xation ;;
esac

sh "$ROOT/tools/build-dist.sh" "$OUT"

SESSIONS=$(mktemp -d -t xation-dist-sessions.XXXXXX)
trap 'rm -rf "$SESSIONS"' EXIT

set +e
OUTPUT=$(printf '/ls\n读 package.json\n你好\n' | XATION_SESSION_DIR="$SESSIONS" "$OUT/$BINARY" 2>&1)
STATUS=$?
set -e
printf '%s\n' "$OUTPUT"

if [ "$STATUS" -ne 0 ]; then
  printf 'xation 退出码 %s\n' "$STATUS" >&2
  exit 1
fi

printf '%s' "$OUTPUT" | grep -q 'kernel/'
printf '%s' "$OUTPUT" | grep -q 'plugagent'
printf '%s' "$OUTPUT" | grep -q '你说的是：你好。'
printf '%s' "$OUTPUT" | grep -q '已全部退出'
