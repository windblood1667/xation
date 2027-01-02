#!/bin/sh
set -e

ROOT=$(cd "$(dirname "$0")/.." && pwd)
OUT="${XATION_DIST_ROOT:-$ROOT/dist}/xation"

case "$(uname -s)" in
  MINGW*|MSYS*|CYGWIN*) BINARY=xation.exe; RUNTIME=node.exe ;;
  *) BINARY=xation; RUNTIME=node ;;
esac

sh "$ROOT/tools/build-dist.sh" "$OUT"

SESSIONS=$(mktemp -d -t xation-dist-sessions.XXXXXX)
FAKE=$(mktemp -d -t xation-dist-fake.XXXXXX)
PRESET_WORK=$(mktemp -d -t xation-dist-presets.XXXXXX)
OPENAI_PID=""
ANTHROPIC_PID=""
cleanup() {
  [ -n "$OPENAI_PID" ] && kill "$OPENAI_PID" 2>/dev/null || true
  [ -n "$ANTHROPIC_PID" ] && kill "$ANTHROPIC_PID" 2>/dev/null || true
  rm -rf "$SESSIONS" "$FAKE" "$PRESET_WORK"
}
trap cleanup EXIT

cat > "$FAKE/openai.mjs" <<'JS'
import { createServer } from 'node:http'
const server = createServer((request, response) => {
  request.resume()
  response.writeHead(200, { 'content-type': 'text/event-stream' })
  response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '真模型回答' } }] })}\n\n`)
  response.write('data: [DONE]\n\n')
  response.end()
})
server.listen(0, '127.0.0.1', () => console.log(server.address().port))
JS

cat > "$FAKE/anthropic.mjs" <<'JS'
import { createServer } from 'node:http'
const server = createServer((request, response) => {
  request.resume()
  response.writeHead(200, { 'content-type': 'text/event-stream' })
  const send = (payload) => response.write(`event: message\ndata: ${JSON.stringify(payload)}\n\n`)
  send({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Anthropic回答' } })
  send({ type: 'message_stop' })
  response.end()
})
server.listen(0, '127.0.0.1', () => console.log(server.address().port))
JS

node "$FAKE/openai.mjs" > "$FAKE/openai.port" 2>&1 &
OPENAI_PID=$!
node "$FAKE/anthropic.mjs" > "$FAKE/anthropic.port" 2>&1 &
ANTHROPIC_PID=$!
OPENAI_PORT=$(node "$ROOT/tools/wait-fixture-port.mjs" "$FAKE/openai.port")
ANTHROPIC_PORT=$(node "$ROOT/tools/wait-fixture-port.mjs" "$FAKE/anthropic.port")

set +e
OUTPUT=$(printf '/ls\n/read package.json\n/plugins\n你好\n' | \
  XATION_BASE_URL="http://127.0.0.1:${OPENAI_PORT}/v1" \
  XATION_API_KEY=test \
  XATION_MODEL=test \
  XATION_SESSION_DIR="$SESSIONS/standard" \
  XATION_HOME="$OUT/.xation" \
  "$OUT/$BINARY" 2>&1)
STATUS=$?
set -e
printf '%s\n' "$OUTPUT"

if [ "$STATUS" -ne 0 ]; then
  printf 'standard 发行版退出码 %s\n' "$STATUS" >&2
  exit 1
fi

printf '%s' "$OUTPUT" | grep -q 'kernel/'
printf '%s' "$OUTPUT" | grep -q 'xation'
printf '%s' "$OUTPUT" | grep -q 'model-router'
printf '%s' "$OUTPUT" | grep -q 'model-openai'
printf '%s' "$OUTPUT" | grep -q 'session-tree'
printf '%s' "$OUTPUT" | grep -q 'tool-cmd'
printf '%s' "$OUTPUT" | grep -q 'tool-web'
printf '%s' "$OUTPUT" | grep -q '真模型回答'
printf '%s' "$OUTPUT" | grep -q '已全部退出'
if printf '%s' "$OUTPUT" | grep -q '你说的是'; then
  printf 'standard 发行版仍然装的是回声模型\n' >&2
  exit 1
fi

# 复用已编译的内核与运行时，快速冒烟测试 anthropic / full / echo 三个预设
make_preset() {
  preset=$1
  dest="$PRESET_WORK/$preset"
  mkdir -p "$dest/.xation/runtime"
  cp "$OUT/$BINARY" "$dest/$BINARY"
  cp "$OUT/.xation/runtime/$RUNTIME" "$dest/.xation/runtime/$RUNTIME"
  cp "$OUT/.xation/version" "$dest/.xation/version"
  cp "$ROOT/LICENSE" "$dest/LICENSE"
  node "$ROOT/tools/bundle-dist.mjs" "$dest/.xation" "$ROOT" "$preset"
}

make_preset anthropic
ANTH_OUT=$(printf '/plugins\n你好\n' | \
  XATION_BASE_URL="http://127.0.0.1:${ANTHROPIC_PORT}/v1" \
  XATION_API_KEY=test \
  XATION_MODEL=claude-test \
  XATION_SESSION_DIR="$SESSIONS/anthropic" \
  XATION_HOME="$PRESET_WORK/anthropic/.xation" \
  "$PRESET_WORK/anthropic/$BINARY" 2>&1)
printf '%s' "$ANTH_OUT" | grep -q 'model-router'
printf '%s' "$ANTH_OUT" | grep -q 'model-anthropic'
printf '%s' "$ANTH_OUT" | grep -q 'Anthropic回答'
printf 'anthropic 预设冒烟通过\n'

make_preset full
FULL_OA=$(printf '/plugins\n你好\n' | \
  XATION_MODEL_PROTOCOL=auto \
  XATION_BASE_URL="http://127.0.0.1:${OPENAI_PORT}/v1" \
  XATION_API_KEY=test \
  XATION_MODEL=test \
  XATION_SESSION_DIR="$SESSIONS/full" \
  XATION_HOME="$PRESET_WORK/full/.xation" \
  "$PRESET_WORK/full/$BINARY" 2>&1)
printf '%s' "$FULL_OA" | grep -q 'model-router'
printf '%s' "$FULL_OA" | grep -q 'model-openai'
printf '%s' "$FULL_OA" | grep -q 'model-anthropic'
printf '%s' "$FULL_OA" | grep -q 'model-echo'
printf '%s' "$FULL_OA" | grep -q 'session-tree'
printf '%s' "$FULL_OA" | grep -q 'usage-calendar'
printf '%s' "$FULL_OA" | grep -q '真模型回答'

FULL_ANTH=$(printf '你好\n' | \
  XATION_MODEL_PROTOCOL=anthropic \
  XATION_BASE_URL="http://127.0.0.1:${ANTHROPIC_PORT}/v1" \
  XATION_API_KEY=test \
  XATION_MODEL=claude-test \
  XATION_SESSION_DIR="$SESSIONS/full" \
  XATION_HOME="$PRESET_WORK/full/.xation" \
  "$PRESET_WORK/full/$BINARY" 2>&1)
printf '%s' "$FULL_ANTH" | grep -q 'Anthropic回答'

FULL_ECHO=$(printf '你好\n' | \
  XATION_MODEL_PROTOCOL=echo \
  XATION_SESSION_DIR="$SESSIONS/full" \
  XATION_HOME="$PRESET_WORK/full/.xation" \
  "$PRESET_WORK/full/$BINARY" 2>&1)
printf '%s' "$FULL_ECHO" | grep -q '你说的是：你好。'
printf 'full 预设冒烟通过（OpenAI + Anthropic + Echo + session-tree + usage-calendar）\n'

make_preset echo
grep -q '"model.verified": "true"' "$PRESET_WORK/echo/.xation/settings.json"
ECHO_OUT=$(env -u XATION_BASE_URL -u XATION_API_KEY -u XATION_MODEL -u XATION_MODEL_PROTOCOL \
  XATION_SESSION_DIR="$SESSIONS/echo" \
  XATION_HOME="$PRESET_WORK/echo/.xation" \
  sh -c "printf '你好\n' | \"$PRESET_WORK/echo/$BINARY\"" 2>&1)
printf '%s' "$ECHO_OUT" | grep -q '你说的是：你好。'
printf 'echo 预设零配置离线冒烟通过\n'
