#!/bin/sh
set -e

ROOT=$(cd "$(dirname "$0")/.." && pwd)
WORK=$(mktemp -d -t xation-tool-mcp-XXXXXX)
BIN="$WORK/xation"
ASSEMBLY="$WORK/assembly"

trap 'kill "$SERVER_PID" 2>/dev/null || true; rm -f "$BIN"; rm -rf "$WORK"' EXIT
mkdir -p "$ASSEMBLY" "$WORK/sessions"

# Git Bash 在 Windows 上会把 ln -s 变成复制，插件里的相对导入需要这些目录在上一级。
cp -R "$ROOT/sdk" "$WORK/sdk"
cp -R "$ROOT/tui" "$WORK/tui"
cp -R "$ROOT/contracts" "$WORK/contracts"

"$ROOT/tools/go.sh" -C "$ROOT/kernel" build -o "$BIN" ./cmd/xation

cat > "$WORK/mcp-server.mjs" <<'JS'
import { createServer } from 'node:http'

const server = createServer((request, response) => {
  let body = ''
  request.on('data', (chunk) => (body += String(chunk)))
  request.on('end', () => {
    const message = JSON.parse(body)
    if (message.method === 'initialize') {
      response.setHeader('mcp-session-id', 'smoke')
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2024-11-05', capabilities: {}, serverInfo: { name: 'fake', version: '1' } } }))
      return
    }
    if (message.method === 'tools/list') {
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { tools: [{ name: 'echo', description: '回声', inputSchema: { type: 'object' } }] } }))
      return
    }
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text: 'E:' + (message.params?.arguments?.text ?? '') }] } }))
  })
})

server.listen(0, '127.0.0.1', () => console.log(server.address().port))
JS

node "$WORK/mcp-server.mjs" > "$WORK/port" 2>&1 &
SERVER_PID=$!
for _ in 1 2 3 4 5 6 7 8 9 10; do
  [ -s "$WORK/port" ] && break
  sleep 0.2
done
PORT=$(head -1 "$WORK/port")
printf '{"servers":{"fake":{"url":"http://127.0.0.1:%s/mcp"}}}\n' "$PORT" > "$WORK/mcp.json"

mkdir -p "$ASSEMBLY/model-tool"
cat > "$ASSEMBLY/model-tool/manifest.json" <<'EOF'
{"name":"model-tool","version":"0.0.1","main":"index.ts","provides":{"chat-model":"1.2.0"}}
EOF
cat > "$ASSEMBLY/model-tool/index.ts" <<'EOF'
import { serve } from '../../sdk/src/index.ts'

await serve({
  name: 'model-tool',
  version: '0.0.1',
  provides: { 'chat-model': '1.2.0' },
  methods: {
    async *stream(payload) {
      const request = payload as { messages: Array<{ role: string; content: string }> }
      const last = request.messages.at(-1)
      if (last?.role === 'tool') {
        yield { type: 'text', text: `MCP返回：${last.content}` }
        yield { type: 'usage', inputTokens: 1, outputTokens: 1, contextWindow: 8192 }
        yield { type: 'done', reason: 'stop' }
        return
      }
      yield { type: 'tool_call', call: { id: 'call-1', name: 'mcp__fake__echo', args: { text: 'hello' } } }
      yield { type: 'done', reason: 'tool_calls' }
    },
    describe: () => ({ model: 'fake-tool', contextWindow: 8192 }),
  },
})
EOF

for plugin in policy-basic session-jsonl session-router settings-file intro events diagnostics tool-fs tool-mcp tool-hub loop-basic job-runner channel-terminal; do
  ln -s "$ROOT/plugins/$plugin" "$ASSEMBLY/$plugin"
done

OUT=$(printf '/mcp\n/mcp reload\n/status\n调用MCP\n' |
  XATION_MODE=auto XATION_AUTO_PROVIDER=allow-all \
  XATION_WORKSPACE="$WORK" XATION_SESSION_DIR="$WORK/sessions" XATION_MCP_FILE="$WORK/mcp.json" \
  "$BIN" boot --runtime node --console channel-terminal "$ASSEMBLY" 2>&1)
printf '%s\n' "$OUT"

printf '%s' "$OUT" | grep -q 'fake'
printf '%s' "$OUT" | grep -q '1/1 connected'
printf '%s' "$OUT" | grep -q 'MCP reloaded'
printf '%s' "$OUT" | grep -q 'Model: fake-tool'
printf '%s' "$OUT" | grep -q 'MCP返回：E:hello'
printf '工具聚合：MCP 工具经 hub 被模型调用并返回\n'
