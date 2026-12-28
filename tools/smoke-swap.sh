#!/bin/sh
set -e

ROOT=$(cd "$(dirname "$0")/.." && pwd)
BIN=$(mktemp -t xation-swap.XXXXXX)
WORK=$(mktemp -d -t xation-swap.XXXXXX)

# Git Bash 在 Windows 上会把 ln -s 变成复制，插件里的相对导入需要这些目录在上一级。
cp -R "$ROOT/sdk" "$WORK/sdk"
cp -R "$ROOT/tui" "$WORK/tui"

SERVER_PID=""
SERVER2_PID=""

cleanup() {
  [ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null
  [ -n "$SERVER2_PID" ] && kill "$SERVER2_PID" 2>/dev/null
  wait "$SERVER_PID" 2>/dev/null || true
  wait "$SERVER2_PID" 2>/dev/null || true
  rm -f "$BIN"
  rm -rf "$WORK"
}
trap cleanup EXIT

BEFORE=$(git -C "$ROOT" status --porcelain -- kernel)
"$ROOT/tools/go.sh" -C "$ROOT/kernel" build -o "$BIN" ./cmd/xation

assemble() {
  target=$1
  shift
  mkdir -p "$target"
  for plugin in policy-basic mode-file session-jsonl session-router settings-file intro events diagnostics tool-fs tool-mcp tool-hub loop-basic job-runner market-local model-router model-registry workspace-ops command-hub channel-terminal; do
    ln -s "$ROOT/plugins/$plugin" "$target/$plugin"
  done
}

assemble "$WORK/a"
ln -s "$ROOT/plugins/model-echo" "$WORK/a/model-echo"

assemble "$WORK/b"
ln -s "$ROOT/plugins/model-openai" "$WORK/b/model-openai"

assemble "$WORK/c"
ln -s "$ROOT/plugins/model-anthropic" "$WORK/c/model-anthropic"

OUT_A=$(printf '你好\n' | XATION_SESSION_DIR="$WORK/sessions" "$BIN" boot --runtime node --console channel-terminal "$WORK/a" 2>&1)
printf '%s' "$OUT_A" | grep -q '你说的是：你好。'
printf 'A 组（回声模型）通过\n'

cat > "$WORK/fake-openai.mjs" <<'JS'
import { createServer } from 'node:http'
const server = createServer((request, response) => {
  request.resume()
  response.writeHead(200, { 'content-type': 'text/event-stream' })
  response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '你好，来自 OpenAI 兼容插件。' } }] })}\n\n`)
  response.write('data: [DONE]\n\n')
  response.end()
})
server.listen(0, '127.0.0.1', () => console.log(server.address().port))
JS

cat > "$WORK/fake-anthropic.mjs" <<'JS'
import { createServer } from 'node:http'
const server = createServer((request, response) => {
  request.resume()
  response.writeHead(200, { 'content-type': 'text/event-stream' })
  const send = (payload) => response.write(`event: message\ndata: ${JSON.stringify(payload)}\n\n`)
  send({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '你好，来自 Anthropic 插件。' } })
  send({ type: 'message_stop' })
  response.end()
})
server.listen(0, '127.0.0.1', () => console.log(server.address().port))
JS

node "$WORK/fake-openai.mjs" > "$WORK/openai.port" 2>&1 &
SERVER_PID=$!
node "$WORK/fake-anthropic.mjs" > "$WORK/anthropic.port" 2>&1 &
SERVER2_PID=$!
OPENAI_PORT=$(node "$ROOT/tools/wait-fixture-port.mjs" "$WORK/openai.port")
ANTHROPIC_PORT=$(node "$ROOT/tools/wait-fixture-port.mjs" "$WORK/anthropic.port")

OUT_B=$(printf '你好\n' | XATION_BASE_URL="http://127.0.0.1:${OPENAI_PORT}/v1" XATION_API_KEY=test XATION_MODEL=test XATION_SESSION_DIR="$WORK/sessions" "$BIN" boot --runtime node --console channel-terminal "$WORK/b" 2>&1)
printf '%s' "$OUT_B" | grep -q '你好，来自 OpenAI 兼容插件。'
printf 'B 组（OpenAI 兼容插件）通过\n'

OUT_C=$(printf '你好\n' | XATION_BASE_URL="http://127.0.0.1:${ANTHROPIC_PORT}/v1" XATION_API_KEY=test XATION_MODEL=test XATION_SESSION_DIR="$WORK/sessions" "$BIN" boot --runtime node --console channel-terminal "$WORK/c" 2>&1)
printf '%s' "$OUT_C" | grep -q '你好，来自 Anthropic 插件。'
printf 'C 组（Anthropic 插件）通过\n'

# D 组：OpenAI + Anthropic + Echo 同时挂载在 model-router 下共存并按协议切换
assemble "$WORK/d"
ln -s "$ROOT/plugins/model-openai" "$WORK/d/model-openai"
ln -s "$ROOT/plugins/model-anthropic" "$WORK/d/model-anthropic"
ln -s "$ROOT/plugins/model-echo" "$WORK/d/model-echo"

OUT_D_OPENAI=$(printf '你好\n' | XATION_MODEL_PROTOCOL=auto XATION_BASE_URL="http://127.0.0.1:${OPENAI_PORT}/v1" XATION_API_KEY=test XATION_MODEL=test XATION_SESSION_DIR="$WORK/sessions-d" "$BIN" boot --runtime node --console channel-terminal "$WORK/d" 2>&1)
printf '%s' "$OUT_D_OPENAI" | grep -q '你好，来自 OpenAI 兼容插件。'

OUT_D_ANTH=$(printf '你好\n' | XATION_MODEL_PROTOCOL=anthropic XATION_BASE_URL="http://127.0.0.1:${ANTHROPIC_PORT}/v1" XATION_API_KEY=test XATION_MODEL=test XATION_SESSION_DIR="$WORK/sessions-d" "$BIN" boot --runtime node --console channel-terminal "$WORK/d" 2>&1)
printf '%s' "$OUT_D_ANTH" | grep -q '你好，来自 Anthropic 插件。'

OUT_D_ECHO=$(printf '你好\n' | XATION_MODEL_PROTOCOL=echo XATION_SESSION_DIR="$WORK/sessions-d" "$BIN" boot --runtime node --console channel-terminal "$WORK/d" 2>&1)
printf '%s' "$OUT_D_ECHO" | grep -q '你说的是：你好。'
printf 'D 组（model-router 多模型共存与协议切换）通过\n'

# E 组：未知第三方模型后端零改动主动登记到 model-router
mkdir -p "$WORK/d/model-custom"
cat > "$WORK/d/model-custom/manifest.json" <<'EOF'
{"name":"model-custom","version":"0.0.1","main":"index.ts","provides":{"model-custom":"1.0.0"},"optionalRequires":{"chat-model":"^1.0.0"}}
EOF
cat > "$WORK/d/model-custom/index.ts" <<'EOF'
import { attachToHub, serve } from '../../sdk/src/index.ts'

await serve({
  name: 'model-custom',
  version: '0.0.1',
  provides: { 'model-custom': '1.0.0' },
  optionalRequires: { 'chat-model': '^1.0.0' },
  methods: {
    async *stream() {
      yield { type: 'text', text: '你好，来自第三方模型后端。' }
      yield { type: 'usage', inputTokens: 1, outputTokens: 1, contextWindow: 8192 }
      yield { type: 'done', reason: 'stop' }
    },
    describe: () => ({ model: 'custom-v1', contextWindow: 8192 }),
  },
  async onReady(runtime) {
    if (!runtime.has('chat-model')) return
    await attachToHub(
      runtime.client('chat-model'),
      { name: 'custom', owner: 'model-custom', protocols: ['custom'], binding: runtime.binding() },
      'model-custom',
    )
  },
})
EOF

OUT_E=$(printf '你好\n' | XATION_MODEL_PROTOCOL=custom XATION_SESSION_DIR="$WORK/sessions-e" "$BIN" boot --runtime node --console channel-terminal "$WORK/d" 2>&1)
printf '%s' "$OUT_E" | grep -q '你好，来自第三方模型后端。'
printf 'E 组（开放登记：未知第三方模型后端零改动接入 model-router）通过\n'

AFTER=$(git -C "$ROOT" status --porcelain -- kernel)
if [ "$BEFORE" != "$AFTER" ]; then
  printf '换装过程改动了内核：\n%s\n' "$AFTER" >&2
  exit 1
fi
printf '三个模型实现互换与共存，内核零改动：通过\n'

