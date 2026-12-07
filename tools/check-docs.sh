#!/bin/sh
set -e

ROOT=$(cd "$(dirname "$0")/.." && pwd)
BIN=$(mktemp -t xation-docs.XXXXXX)
DIR=$(mktemp -d -t xation-docs-plugins.XXXXXX)
trap 'rm -f "$BIN"; rm -rf "$DIR"' EXIT

"$ROOT/tools/go.sh" -C "$ROOT/kernel" build -o "$BIN" .

for plugin in "$ROOT"/plugins/*; do
  ln -s "$plugin" "$DIR/$(basename "$plugin")"
done
ln -s "$ROOT/examples/hello" "$DIR/hello"

"$BIN" plugins "$DIR" | grep -q 'hello@0.0.1'
printf '模板插件被识别\n'

SESSIONS=$(mktemp -d -t xation-docs-sessions.XXXXXX)
trap 'rm -f "$BIN"; rm -rf "$DIR" "$SESSIONS"' EXIT

OUTPUT=$(printf '你好\n' | XATION_SESSION_DIR="$SESSIONS" "$BIN" boot --runtime node --console channel-terminal "$DIR" 2>&1)
printf '%s' "$OUTPUT" | grep -q '你说的是：你好。'
printf '带模板插件的整机启动通过\n'
