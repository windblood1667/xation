#!/bin/sh
set -e

ROOT=$(cd "$(dirname "$0")/.." && pwd)
BIN=$(mktemp -t xation-tool.XXXXXX)
WORK=$(mktemp -d -t xation-tool-smoke.XXXXXX)
trap 'rm -f "$BIN"; rm -rf "$WORK"' EXIT

"$ROOT/tools/go.sh" -C "$ROOT/kernel" build -o "$BIN" .

ASSEMBLY="$WORK/assembly"
mkdir -p "$ASSEMBLY"
for plugin in model-echo policy-basic session-jsonl settings-file intro events diagnostics loop-basic channel-terminal; do
  ln -s "$ROOT/plugins/$plugin" "$ASSEMBLY/$plugin"
done
ln -s "$ROOT/plugins-official/tool-cmd" "$ASSEMBLY/tool-cmd"

EXPECTED=$(pwd -P)

OUTPUT=$(printf '执行 pwd\n' | XATION_MODE=auto XATION_WORKSPACE="$EXPECTED" XATION_SESSION_DIR="$WORK/sessions" "$BIN" boot --runtime node --console channel-terminal "$ASSEMBLY" 2>&1)
printf '%s\n' "$OUTPUT"

printf '%s' "$OUTPUT" | grep -q "工具返回：${EXPECTED}"
printf '只读命令工具被模型调用并返回了工作目录\n'
