#!/bin/sh
set -e

ROOT=$(cd "$(dirname "$0")/.." && pwd)
BIN=$(mktemp -t xation-swap.XXXXXX)
SERVERS=$(mktemp -d -t xation-swap-servers.XXXXXX)
trap 'rm -rf "$BIN" "$SERVERS"' EXIT

BEFORE=$(git -C "$ROOT" status --porcelain -- kernel)
"$ROOT/tools/go.sh" -C "$ROOT/kernel" build -o "$BIN" .

mkdir -p "$SERVERS/a" "$SERVERS/b"
ln -s "$ROOT/plugins/policy-basic" "$SERVERS/a/policy-basic"
ln -s "$ROOT/plugins/tool-fs" "$SERVERS/a/tool-fs"
ln -s "$ROOT/plugins/loop-basic" "$SERVERS/a/loop-basic"
ln -s "$ROOT/plugins/channel-terminal" "$SERVERS/a/channel-terminal"
ln -s "$ROOT/plugins/model-echo" "$SERVERS/a/model-echo"

ln -s "$ROOT/plugins/policy-basic" "$SERVERS/b/policy-basic"
ln -s "$ROOT/plugins/tool-fs" "$SERVERS/b/tool-fs"
ln -s "$ROOT/plugins/loop-basic" "$SERVERS/b/loop-basic"
ln -s "$ROOT/plugins/channel-terminal" "$SERVERS/b/channel-terminal"
ln -s "$ROOT/plugins-official/model-openai" "$SERVERS/b/model-openai"

OUT_A=$(printf '你好\n' | "$BIN" boot --runtime node --console channel-terminal "$SERVERS/a" 2>&1)
printf '%s' "$OUT_A" | grep -q '你说的是：你好。'
printf 'A 组（回声模型）通过\n'

cat > "$SERVERS/fake.mjs" <<'JS'
import { createServer } from 'node:http'
const server = createServer((request, response) => {
  request.resume()
  response.writeHead(200, { 'content-type': 'text/event-stream' })
  response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '你好' } }] })}\n\n`)
  response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '，来自交换验证。' } }] })}\n\n`)
  response.write('data: [DONE]\n\n')
  response.end()
})
server.listen(0, '127.0.0.1', () => console.log(server.address().port))
JS

node "$SERVERS/fake.mjs" > "$SERVERS/port.txt" 2>&1 &
SERVER_PID=$!
trap 'kill $SERVER_PID 2>/dev/null; wait $SERVER_PID 2>/dev/null || true; rm -rf "$BIN" "$SERVERS"' EXIT
sleep 1
PORT=$(head -1 "$SERVERS/port.txt")

OUT_B=$(printf '你好\n' | XATION_BASE_URL="http://127.0.0.1:${PORT}/v1" XATION_API_KEY=test XATION_MODEL=test "$BIN" boot --runtime node --console channel-terminal "$SERVERS/b" 2>&1)
printf '%s' "$OUT_B" | grep -q '你好，来自交换验证。'
printf 'B 组（真模型插件）通过\n'

AFTER=$(git -C "$ROOT" status --porcelain -- kernel)
if [ "$BEFORE" != "$AFTER" ]; then
  printf '换装过程改动了内核：\n%s\n' "$AFTER" >&2
  exit 1
fi
printf '换装未改动内核：通过\n'
