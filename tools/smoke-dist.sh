#!/bin/sh
set -e

ROOT=$(cd "$(dirname "$0")/.." && pwd)
OUT="${XATION_DIST_ROOT:-$ROOT/dist}/xation"

case "$(uname -s)" in
  MINGW*|MSYS*|CYGWIN*) BINARY=xation.exe ;;
  *) BINARY=xation ;;
esac

sh "$ROOT/tools/build-dist.sh" "$OUT"

SESSIONS=$(mktemp -d -t xation-dist-sessions.XXXXXX)
FAKE=$(mktemp -d -t xation-dist-fake.XXXXXX)
SERVER_PID=""
cleanup() {
  [ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null || true
  rm -rf "$SESSIONS" "$FAKE"
}
trap cleanup EXIT

cat > "$FAKE/server.mjs" <<'JS'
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

node "$FAKE/server.mjs" > "$FAKE/port" 2>&1 &
SERVER_PID=$!
PORT=$(node "$ROOT/tools/wait-fixture-port.mjs" "$FAKE/port")

set +e
OUTPUT=$(printf '/ls\n/read package.json\n/plugins\n你好\n' | \
  XATION_BASE_URL="http://127.0.0.1:${PORT}/v1" \
  XATION_API_KEY=test \
  XATION_MODEL=test \
  XATION_SESSION_DIR="$SESSIONS" \
  XATION_HOME="$OUT/.xation" \
  "$OUT/$BINARY" 2>&1)
STATUS=$?
set -e
printf '%s\n' "$OUTPUT"

if [ "$STATUS" -ne 0 ]; then
  printf 'xation 退出码 %s\n' "$STATUS" >&2
  exit 1
fi

printf '%s' "$OUTPUT" | grep -q 'kernel/'
printf '%s' "$OUTPUT" | grep -q 'plugagent'
printf '%s' "$OUTPUT" | grep -q 'model-openai'
printf '%s' "$OUTPUT" | grep -q 'tool-cmd'
printf '%s' "$OUTPUT" | grep -q 'tool-web'
printf '%s' "$OUTPUT" | grep -q '真模型回答'
printf '%s' "$OUTPUT" | grep -q '已全部退出'
if printf '%s' "$OUTPUT" | grep -q '你说的是'; then
  printf '发行版仍然装的是回声模型\n' >&2
  exit 1
fi
