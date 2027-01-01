#!/bin/sh
set -e

ROOT=$(cd "$(dirname "$0")/.." && pwd)
BIN=$(mktemp -t xation-tool.XXXXXX)
WORK=$(mktemp -d -t xation-tool-smoke.XXXXXX)

# Git Bash 在 Windows 上会把 ln -s 变成复制，插件里的相对导入需要这些目录在上一级。
cp -R "$ROOT/sdk" "$WORK/sdk"
cp -R "$ROOT/tui" "$WORK/tui"
trap 'rm -f "$BIN"; rm -rf "$WORK"' EXIT

"$ROOT/tools/go.sh" -C "$ROOT/kernel" build -o "$BIN" ./cmd/xation

ASSEMBLY="$WORK/assembly"
mkdir -p "$ASSEMBLY"
for plugin in model-router model-echo policy-basic mode-file session-jsonl session-router settings-file intro events diagnostics tool-hub loop-basic job-runner market-local model-registry workspace-ops command-hub channel-terminal; do
  ln -s "$ROOT/plugins/$plugin" "$ASSEMBLY/$plugin"
done
ln -s "$ROOT/plugins/tool-cmd" "$ASSEMBLY/tool-cmd"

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

OPEN_ASSEMBLY="$WORK/open-assembly"
mkdir -p "$OPEN_ASSEMBLY/tool-custom" "$OPEN_ASSEMBLY/model-custom"
for plugin in model-router policy-basic mode-file session-jsonl session-router settings-file intro events diagnostics tool-hub loop-basic job-runner market-local model-registry workspace-ops command-hub channel-terminal; do
  ln -s "$ROOT/plugins/$plugin" "$OPEN_ASSEMBLY/$plugin"
done

cat > "$OPEN_ASSEMBLY/tool-custom/manifest.json" <<'EOF'
{"name":"tool-custom","version":"0.0.1","main":"index.ts","optionalRequires":{"tool-hub":"^0.1.0"}}
EOF
cat > "$OPEN_ASSEMBLY/tool-custom/index.ts" <<'EOF'
import { attachToHub, serve } from '../../sdk/src/index.ts'

await serve({
  name: 'tool-custom',
  version: '0.0.1',
  optionalRequires: { 'tool-hub': '^0.1.0' },
  methods: {
    list: () => [{ name: 'custom_ping', kind: 'read', description: 'third-party ping', parameters: { type: 'object' } }],
    call: (payload) => {
      const name = String((payload as { name?: unknown } | null)?.name ?? '')
      if (name !== 'custom_ping') throw new Error(`未知工具：${name}`)
      return 'pong-from-thirdparty'
    },
    describe: () => ({ name: 'tool-custom', sourceKind: 'custom', version: '1.0.0', tools: ['custom_ping'] }),
  },
  async onReady(runtime) {
    if (!runtime.has('tool-hub')) return
    await attachToHub(
      runtime.client('tool-hub'),
      { name: 'tool-custom', owner: 'tool-custom', binding: runtime.binding() },
      'tool-custom',
    )
  },
})
EOF

cat > "$OPEN_ASSEMBLY/model-custom/manifest.json" <<'EOF'
{"name":"model-custom","version":"0.0.1","main":"index.ts","optionalRequires":{"model-router":"^0.1.0"}}
EOF
cat > "$OPEN_ASSEMBLY/model-custom/index.ts" <<'EOF'
import { attachToHub, serve } from '../../sdk/src/index.ts'

await serve({
  name: 'model-custom',
  version: '0.0.1',
  optionalRequires: { 'model-router': '^0.1.0' },
  methods: {
    async *stream(payload) {
      const request = payload as { messages: Array<{ role: string; content: string }> }
      const last = request.messages.at(-1)
      if (last?.role === 'tool') {
        yield { type: 'text', text: `第三方返回：${last.content}` }
        yield { type: 'usage', inputTokens: 1, outputTokens: 1, contextWindow: 8192 }
        yield { type: 'done', reason: 'stop' }
        return
      }
      yield { type: 'tool_call', call: { id: 'custom-1', name: 'custom_ping', args: {} } }
      yield { type: 'done', reason: 'tool_calls' }
    },
    describe: () => ({ model: 'fake-custom', contextWindow: 8192 }),
  },
  async onReady(runtime) {
    if (!runtime.has('model-router')) return
    await attachToHub(
      runtime.client('model-router'),
      { name: 'custom', owner: 'model-custom', protocols: ['custom'], binding: runtime.binding() },
      'model-custom',
    )
  },
})
EOF

CUSTOM_OUT=$(printf '测第三方工具\n' | XATION_MODEL_PROTOCOL=custom XATION_MODE=auto XATION_AUTO_PROVIDER=allow-all XATION_WORKSPACE="$WORKSPACE" XATION_SESSION_DIR="$WORK/custom-sessions" "$BIN" boot --runtime node --console channel-terminal "$OPEN_ASSEMBLY" 2>&1)
printf '%s\n' "$CUSTOM_OUT"
printf '%s' "$CUSTOM_OUT" | grep -q '第三方返回：pong-from-thirdparty'
printf '开放登记：未知第三方工具插件零改动接入 tool-hub 并被调用成功\n'
