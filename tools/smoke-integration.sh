#!/bin/sh
set -e

ROOT=$(cd "$(dirname "$0")/.." && pwd)
BIN=$(mktemp -t xation-integration.XXXXXX)
WS=$(mktemp -d -t xation-ws.XXXXXX)
WORK=$(mktemp -d -t xation-integration-plugins.XXXXXX)
trap 'rm -f "$BIN"; rm -rf "$WS" "$WORK"' EXIT

cp -R "$ROOT/sdk" "$WORK/sdk"
cp -R "$ROOT/tui" "$WORK/tui"
ASSEMBLY="$WORK/plugins"
mkdir -p "$ASSEMBLY"
. "$ROOT/tools/plugin-sets.sh"
for plugin in $OFFLINE_PLUGINS; do
  ln -s "$ROOT/plugins/$plugin" "$ASSEMBLY/$plugin"
done

"$ROOT/tools/go.sh" -C "$ROOT/kernel" build -o "$BIN" ./cmd/xation
mkdir -p "$WS/sub"

OUTPUT=$(printf '/mode acceptEdits\n/write hello.txt 你好\n/cd sub\n/write hello.txt 世界\n/read hello.txt\n你好\n' |
  XATION_WORKSPACE="$WS" XATION_SESSION_DIR="$WS/sessions" "$BIN" boot --runtime node --console channel-terminal "$ASSEMBLY" 2>&1)
printf '%s\n' "$OUTPUT"

printf '%s' "$OUTPUT" | grep -q '已写入 hello.txt'
printf '%s' "$OUTPUT" | grep -q 'Switched workspace'
printf '%s' "$OUTPUT" | grep -q '你说的是：你好。'
grep -q '你好' "$WS/hello.txt"
grep -q '世界' "$WS/sub/hello.txt"

PNG_B64='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nWQAAAAASUVORK5CYII='
node -e "require('node:fs').writeFileSync(process.argv[1], Buffer.from(process.argv[2], 'base64'))" "$WS/screen.png" "$PNG_B64"
IMG_OUTPUT=$(printf '/attach screen.png\n看图\n' |
  XATION_WORKSPACE="$WS" XATION_SESSION_DIR="$WS/image-sessions" "$BIN" boot --runtime node --console channel-terminal "$ASSEMBLY" 2>&1)
printf '%s\n' "$IMG_OUTPUT"
printf '%s' "$IMG_OUTPUT" | grep -q '收到 1 张图片'
printf '图片附件经管道模式传递成功\n'

DENY_WS=$(mktemp -d -t xation-deny.XXXXXX)
CMD_HOME=$(mktemp -d -t xation-cmd-home.XXXXXX)
cmd_ws_cleanup() { rm -f "$BIN"; rm -rf "$WS" "$DENY_WS" "$CMD_HOME" "$WORK"; }
trap cmd_ws_cleanup EXIT
DENY_OUTPUT=$(printf '/write deny.txt x\n' | XATION_WORKSPACE="$DENY_WS" XATION_SESSION_DIR="$DENY_WS/sessions" "$BIN" boot --runtime node --console channel-terminal "$ASSEMBLY" 2>&1)
printf '%s' "$DENY_OUTPUT" | grep -q 'Cancelled'
test ! -f "$DENY_WS/deny.txt"
printf 'manual 模式下管道写入被拒绝\n'
printf '多轮、写入、读回都对\n'

CMD_OUTPUT=$(printf '你好\n/copy list\n/copy 1 copy-out.txt\n/export export-out.txt\n/export export-out.txt\n/export --force export-out.txt\n/diff\n' |
  XATION_HOME="$CMD_HOME" XATION_WORKSPACE="$WS" XATION_SESSION_DIR="$WS/cmd-sessions" "$BIN" boot --runtime node --console channel-terminal "$ASSEMBLY" 2>&1)
printf '%s\n' "$CMD_OUTPUT"
printf '%s' "$CMD_OUTPUT" | grep -q 'Copyable segments'
printf '%s' "$CMD_OUTPUT" | grep -q 'Wrote copy segment 1'
grep -q '你说的是' "$WS/copy-out.txt"
printf '%s' "$CMD_OUTPUT" | grep -q 'Export target already exists'
printf '%s' "$CMD_OUTPUT" | grep -q 'Exported'
printf '%s' "$CMD_OUTPUT" | grep -q 'Cannot run git diff'

mkdir -p "$CMD_HOME/skills/review"
cat > "$CMD_HOME/skills/review/SKILL.md" <<'MD'
---
name: review
description: Review code
---
Review body text.
MD
cat > "$CMD_HOME/hooks.json" <<'JSON'
{"PreToolUse":[{"matcher":"write","command":"echo blocked"}]}
JSON
EXT_OUTPUT=$(printf '/skills\n/skills show review\n/skills disable review\n/skills\n/skills enable review\n/hooks\n' |
  XATION_HOME="$CMD_HOME" XATION_WORKSPACE="$WS" XATION_SESSION_DIR="$WS/ext-sessions" \
  XATION_SKILL_DIRS="$CMD_HOME/skills" XATION_HOOKS_FILE="$CMD_HOME/hooks.json" \
  XATION_EXTENSIONS_STATE="$CMD_HOME/extensions-state.json" \
  "$BIN" boot --runtime node --console channel-terminal "$ASSEMBLY" 2>&1)
printf '%s\n' "$EXT_OUTPUT"
printf '%s' "$EXT_OUTPUT" | grep -q 'Review body text'
printf '%s' "$EXT_OUTPUT" | grep -q 'disabled'
printf '%s' "$EXT_OUTPUT" | grep -q 'enabled'
printf '%s' "$EXT_OUTPUT" | grep -q 'PreToolUse'
printf '复制片段、导出覆盖保护、diff 错误路径和技能/hooks 命令通过\n'
