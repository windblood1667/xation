#!/bin/sh
set -e

ROOT=$(cd "$(dirname "$0")/.." && pwd)
BIN=$(mktemp -t xation-onboarding.XXXXXX)
WORK=$(mktemp -d -t xation-onboarding.XXXXXX)

# Git Bash 在 Windows 上会把 ln -s 变成复制，插件里的相对导入需要这些目录在上一级。
cp -R "$ROOT/sdk" "$WORK/sdk"
cp -R "$ROOT/tui" "$WORK/tui"

SERVER_PID=""

cleanup() {
  if [ -n "$SERVER_PID" ]; then
    kill "$SERVER_PID" 2>/dev/null
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  rm -f "$BIN"
  rm -rf "$WORK"
}
trap cleanup EXIT

"$ROOT/tools/go.sh" -C "$ROOT/kernel" build -o "$BIN" ./cmd/xation

ASSEMBLY="$WORK/assembly"
mkdir -p "$ASSEMBLY"
for plugin in policy-basic mode-file session-jsonl session-router settings-file intro events diagnostics tool-fs tool-mcp tool-hub loop-basic job-runner market-local model-router model-registry workspace-ops command-hub channel-terminal; do
  ln -s "$ROOT/plugins/$plugin" "$ASSEMBLY/$plugin"
done
ln -s "$ROOT/plugins/model-openai" "$ASSEMBLY/model-openai"

cat > "$WORK/fake.mjs" <<'JS'
import { createServer } from 'node:http'
const server = createServer((request, response) => {
  request.resume()
  response.writeHead(200, { 'content-type': 'text/event-stream' })
  response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '配置成功，我在。' } }] })}\n\n`)
  response.write('data: [DONE]\n\n')
  response.end()
})
server.listen(0, '127.0.0.1', () => console.log(server.address().port))
JS

node "$WORK/fake.mjs" > "$WORK/port.txt" 2>&1 &
SERVER_PID=$!
PORT=$(node "$ROOT/tools/wait-fixture-port.mjs" "$WORK/port.txt")

SETTINGS="$WORK/settings.json"
SESSIONS="$WORK/sessions"

INPUT=$(printf '你好\nhttp://127.0.0.1:%s/v1\nsk-test\nfake-model\n' "$PORT")
OUT1=$(printf '%s\n' "$INPUT" | XATION_SETTINGS_FILE="$SETTINGS" XATION_SESSION_DIR="$SESSIONS" "$BIN" boot --runtime node --console channel-terminal "$ASSEMBLY" 2>&1)
printf '%s\n' "$OUT1"

printf '%s' "$OUT1" | grep -q 'API endpoint:'
printf '%s' "$OUT1" | grep -q 'Connection succeeded'
printf '%s' "$OUT1" | grep -q '配置成功，我在。'
printf '首次运行完成引导并对话\n'

grep -q 'model.baseUrl' "$SETTINGS"
grep -q '"model.verified": *"true"' "$SETTINGS"
printf '配置已写入设置文件并通过连通性测试\n'

OUT2=$(printf '你好\n' | XATION_SETTINGS_FILE="$SETTINGS" XATION_SESSION_DIR="$SESSIONS" "$BIN" boot --runtime node --console channel-terminal "$ASSEMBLY" 2>&1)
printf '%s' "$OUT2" | grep -q '配置成功，我在。'
if printf '%s' "$OUT2" | grep -q 'API endpoint:'; then
  printf '第二次运行仍然要求配置\n' >&2
  exit 1
fi
printf '第二次运行直接可用，无需环境变量\n'

MINIMAL="$WORK/minimal"
mkdir -p "$MINIMAL"
for plugin in model-echo model-router session-router session-jsonl settings-file policy-basic tool-hub loop-basic events command-hub channel-terminal; do
  ln -s "$ROOT/plugins/$plugin" "$MINIMAL/$plugin"
done

OUT_MIN=$(printf '/plugins\n你好\n' | XATION_SESSION_DIR="$WORK/minimal-sessions" XATION_SETTINGS_FILE="$WORK/minimal-settings.json" "$BIN" boot --runtime node --console channel-terminal "$MINIMAL" 2>&1)
printf '%s\n' "$OUT_MIN"
printf '%s' "$OUT_MIN" | grep -q '你说的是：你好。'
printf '%s' "$OUT_MIN" | grep -q '已全部退出'
printf '无可选插件（无 intro/diagnostics/market-local）可正常启动并对话\n'
