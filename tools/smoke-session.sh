#!/bin/sh
set -e

ROOT=$(cd "$(dirname "$0")/.." && pwd)
BIN=$(mktemp -t xation-session.XXXXXX)
DIR=$(mktemp -d -t xation-sessions.XXXXXX)
WORK=$(mktemp -d -t xation-session-plugins.XXXXXX)
trap 'rm -f "$BIN"; rm -rf "$DIR" "$WORK"' EXIT

cp -R "$ROOT/sdk" "$WORK/sdk"
cp -R "$ROOT/tui" "$WORK/tui"
ASSEMBLY="$WORK/plugins"
mkdir -p "$ASSEMBLY"
. "$ROOT/tools/plugin-sets.sh"
for plugin in $OFFLINE_PLUGINS; do
  ln -s "$ROOT/plugins/$plugin" "$ASSEMBLY/$plugin"
done

"$ROOT/tools/go.sh" -C "$ROOT/kernel" build -o "$BIN" ./cmd/xation

OUT1=$(printf '你好\n' | XATION_SESSION_DIR="$DIR" "$BIN" boot --runtime node --console channel-terminal "$ASSEMBLY" 2>&1)
printf '%s' "$OUT1" | grep -q '你说的是：你好。'
printf '第一次对话写入磁盘会话\n'

FILES=$(ls "$DIR"/*.jsonl 2>/dev/null | wc -l | tr -d ' ')
[ "$FILES" -ge 1 ] || { printf '没有生成会话文件\n' >&2; exit 1; }
printf '会话文件已生成\n'
SESSION_FILE=$(ls "$DIR"/*.jsonl | head -n 1)
grep -q '"usage":{"inputTokens"' "$SESSION_FILE"
grep -q '"worked":{"durationMs"' "$SESSION_FILE"
printf '会话记录保存真实用量与 Worked 收尾\n'

OUT2=$(printf '记得多少\n' | XATION_SESSION_DIR="$DIR" XATION_RESUME=latest "$BIN" boot --runtime node --console channel-terminal "$ASSEMBLY" 2>&1)
printf '%s' "$OUT2" | grep -q '我记得 3 条。'
printf '续接后模型看到了之前的对话\n'

OUT3=$(printf '/session\n' | XATION_SESSION_DIR="$DIR" XATION_RESUME=latest "$BIN" boot --runtime node --console channel-terminal "$ASSEMBLY" 2>&1)
printf '%s' "$OUT3" | grep -q 'resumed'
printf '/session 显示已续接\n'

GOAL1=$(printf '/goal offline-check\n' | XATION_HOME="$DIR" XATION_SESSION_DIR="$DIR" "$BIN" boot --runtime node --console channel-terminal "$ASSEMBLY" 2>&1)
printf '%s' "$GOAL1" | grep -q '你说的是：offline-check。'
printf '%s' "$GOAL1" | grep -q 'Goal paused:'
GOAL2=$(printf '/goal\n/goal clear\n/goal\n' | XATION_HOME="$DIR" XATION_SESSION_DIR="$DIR" XATION_RESUME=latest "$BIN" boot --runtime node --console channel-terminal "$ASSEMBLY" 2>&1)
printf '%s' "$GOAL2" | grep -q 'Goal: offline-check'
printf '%s' "$GOAL2" | grep -q 'Goal cleared'
printf '%s' "$GOAL2" | grep -q 'No goal'
printf '/goal 判断失败暂停、重启后查看与清除通过\n'
