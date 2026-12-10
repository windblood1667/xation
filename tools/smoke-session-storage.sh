#!/bin/sh
set -e

ROOT=$(cd "$(dirname "$0")/.." && pwd)
TMP=$(mktemp -d /tmp/xation-storage-XXXXXX)
BIN="$TMP/xation"
ASSEMBLY="$TMP/plugins"

trap 'rm -f "$BIN"; rm -rf "$TMP"' EXIT
mkdir -p "$ASSEMBLY" "$TMP/home" "$TMP/sessions" "$TMP/tree"

# Git Bash 在 Windows 上会把 ln -s 变成复制，插件里的相对导入需要这些目录在上一级。
cp -R "$ROOT/sdk" "$TMP/sdk"
cp -R "$ROOT/tui" "$TMP/tui"
cp -R "$ROOT/contracts" "$TMP/contracts"

"$ROOT/tools/go.sh" -C "$ROOT/kernel" build -o "$BIN" ./cmd/xation
for d in "$ROOT"/plugins/*; do
  ln -s "$d" "$ASSEMBLY/$(basename "$d")"
done
ln -s "$ROOT/plugins-official/session-tree" "$ASSEMBLY/session-tree"

OUT=$(printf '/storage\n/clear tree\n你好\n/storage\n/sessions\n/convert jsonl\n/storage\n/sessions\n' |
  XATION_HOME="$TMP/home" XATION_SESSION_DIR="$TMP/sessions" XATION_SESSION_TREE_DIR="$TMP/tree" \
  "$BIN" boot --runtime node --console channel-terminal "$ASSEMBLY" 2>&1)
printf '%s\n' "$OUT"

printf '%s' "$OUT" | grep -q '可用：线性、树形'
printf '%s' "$OUT" | grep -q '已开始新会话.*树形'
printf '%s' "$OUT" | grep -q '当前会话：树形'
printf '%s' "$OUT" | grep -q '\[树形\]'
printf '%s' "$OUT" | grep -q '从 树形 转到 线性'
printf '%s' "$OUT" | grep -q '当前会话：线性'
printf '%s' "$OUT" | grep -q '\[线性\]'

OUT2=$(printf '/session\n你好\n' |
  XATION_HOME="$TMP/home" XATION_SESSION_DIR="$TMP/sessions" XATION_SESSION_TREE_DIR="$TMP/tree" \
  XATION_SESSION_STORAGE=tree "$BIN" boot --runtime node --console channel-terminal "$ASSEMBLY" 2>&1)
printf '%s' "$OUT2" | grep -q '树形'

printf '会话存储多后端与格式转换通过\n'
