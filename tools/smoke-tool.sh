#!/bin/sh
set -e

ROOT=$(cd "$(dirname "$0")/.." && pwd)
BIN=$(mktemp -t xation-tool.XXXXXX)
WORK=$(mktemp -d -t xation-tool-smoke.XXXXXX)

# Git Bash 在 Windows 上会把 ln -s 变成复制，插件里的相对导入需要这些目录在上一级。
cp -R "$ROOT/sdk" "$WORK/sdk"
cp -R "$ROOT/tui" "$WORK/tui"
cp -R "$ROOT/contracts" "$WORK/contracts"
trap 'rm -f "$BIN"; rm -rf "$WORK"' EXIT

"$ROOT/tools/go.sh" -C "$ROOT/kernel" build -o "$BIN" ./cmd/xation

ASSEMBLY="$WORK/assembly"
mkdir -p "$ASSEMBLY"
for plugin in model-echo policy-basic session-jsonl session-router settings-file intro events diagnostics tool-hub loop-basic job-runner channel-terminal; do
  ln -s "$ROOT/plugins/$plugin" "$ASSEMBLY/$plugin"
done
ln -s "$ROOT/plugins-official/tool-cmd" "$ASSEMBLY/tool-cmd"

WORKSPACE=$(pwd -P)

case "$(uname -s)" in
  MINGW*|MSYS*|CYGWIN*) EXPECT='git version' ;;
  *) EXPECT="$WORKSPACE" ;;
esac

OUTPUT=$(printf '执行命令\n' | XATION_MODE=auto XATION_AUTO_PROVIDER=allow-all XATION_WORKSPACE="$WORKSPACE" XATION_SESSION_DIR="$WORK/sessions" "$BIN" boot --runtime node --console channel-terminal "$ASSEMBLY" 2>&1)
printf '%s\n' "$OUTPUT"

if [ "$EXPECT" = "git version" ]; then
  printf '%s' "$OUTPUT" | grep -q '工具返回：git version'
  printf '命令工具被模型调用并返回了 git 版本\n'
else
  printf '%s' "$OUTPUT" | grep -qF "工具返回：${EXPECT}"
  printf '命令工具被模型调用并返回了工作目录\n'
fi

BLOCKED=$(printf '执行命令\n' | XATION_MODE=auto XATION_AUTO_PROVIDER=ask XATION_WORKSPACE="$WORKSPACE" XATION_SESSION_DIR="$WORK/sessions" "$BIN" boot --runtime node --console channel-terminal "$ASSEMBLY" 2>&1)
printf '%s' "$BLOCKED" | grep -q 'Denied:'
printf '需要审批而管道无法交互时，命令被拒绝\n'
