#!/bin/sh
set -e

ROOT=$(cd "$(dirname "$0")/.." && pwd)
WS=$(mktemp -d -t xation-docs.XXXXXX)
PLUGINS="$WS/plugins"
SESSIONS="$WS/sessions"

case "$(uname -s)" in
  MINGW*|MSYS*|CYGWIN*) BIN="$WS/xation.exe" ;;
  *) BIN="$WS/xation" ;;
esac

trap 'rm -rf "$WS"' EXIT

"$ROOT/tools/go.sh" -C "$ROOT/kernel" build -o "$BIN" ./cmd/xation

mkdir -p "$PLUGINS"

# 用复制而不是软链接：Git Bash 在 Windows 上会把 ln -s 变成复制，
# 插件里的相对导入（../../sdk）需要这些目录就在上一级。
cp -R "$ROOT/sdk" "$WS/sdk"
cp -R "$ROOT/tui" "$WS/tui"
cp -R "$ROOT/contracts" "$WS/contracts"

for plugin in "$ROOT"/plugins/*; do
  cp -R "$plugin" "$PLUGINS/$(basename "$plugin")"
done
cp -R "$ROOT/examples/hello" "$PLUGINS/hello"

"$BIN" plugins "$PLUGINS" | grep -q 'hello@0.0.1'
printf '模板插件被识别\n'

OUTPUT=$(printf '你好\n' | XATION_SESSION_DIR="$SESSIONS" "$BIN" boot --runtime node --console channel-terminal "$PLUGINS" 2>&1)
printf '%s' "$OUTPUT" | grep -q '你说的是：你好。'
printf '带模板插件的整机启动通过\n'
