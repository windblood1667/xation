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

"$ROOT/tools/go.sh" -C "$ROOT/kernel" build -o "$BIN" ./cmd/xation
. "$ROOT/tools/plugin-sets.sh"
for plugin in $OFFLINE_PLUGINS session-tree; do
  ln -s "$ROOT/plugins/$plugin" "$ASSEMBLY/$plugin"
done

OUT=$(printf '/storage\n/clear tree\n你好\n/storage\n/sessions\n/convert jsonl\n/storage\n/sessions\n' |
  XATION_HOME="$TMP/home" XATION_SESSION_DIR="$TMP/sessions" XATION_SESSION_TREE_DIR="$TMP/tree" \
  "$BIN" boot --runtime node --console channel-terminal "$ASSEMBLY" 2>&1)
printf '%s\n' "$OUT"

printf '%s' "$OUT" | grep -q 'Available: linear, tree'
printf '%s' "$OUT" | grep -q 'Started new session.*(tree)'
printf '%s' "$OUT" | grep -q 'Current session: tree'
printf '%s' "$OUT" | grep -q '\[tree\]'
printf '%s' "$OUT" | grep -q 'from tree to linear'
printf '%s' "$OUT" | grep -q 'Current session: linear'
printf '%s' "$OUT" | grep -q '\[linear\]'

OUT2=$(printf '/session\n你好\n' |
  XATION_HOME="$TMP/home" XATION_SESSION_DIR="$TMP/sessions" XATION_SESSION_TREE_DIR="$TMP/tree" \
  XATION_SESSION_STORAGE=tree "$BIN" boot --runtime node --console channel-terminal "$ASSEMBLY" 2>&1)
printf '%s' "$OUT2" | grep -q 'tree'

printf '会话存储多后端与格式转换通过\n'

mkdir -p "$ASSEMBLY/session-custom"
cat > "$ASSEMBLY/session-custom/manifest.json" <<'EOF'
{"name":"session-custom","version":"0.0.1","main":"index.ts","provides":{"session-custom":"1.0.0"},"optionalRequires":{"session":"^1.0.0"}}
EOF
cat > "$ASSEMBLY/session-custom/index.ts" <<'EOF'
import { attachToHub, serve } from '../../sdk/src/index.ts'

const sessions = new Map<string, Array<{ role: string; content: string; at: number }>>()

await serve({
  name: 'session-custom',
  version: '0.0.1',
  provides: { 'session-custom': '1.0.0' },
  optionalRequires: { session: '^1.0.0' },
  methods: {
    append: (payload) => {
      const input = payload as { sessionId: string; record: { role: string; content: string; at: number } }
      const list = sessions.get(input.sessionId) ?? []
      list.push(input.record)
      sessions.set(input.sessionId, list)
      return { seq: list.length - 1 }
    },
    load: (payload) => {
      const id = String((payload as { sessionId?: unknown }).sessionId ?? '')
      const records = sessions.get(id)
      return records === undefined ? null : { id, records }
    },
    latest: () => {
      let best: { id: string; at: number } | null = null
      for (const [id, records] of sessions) {
        const last = records.at(-1)
        if (last !== undefined && (best === null || last.at > best.at)) best = { id, at: last.at }
      }
      return best === null ? null : { id: best.id }
    },
    list: () => [...sessions.keys()].map((id) => ({ id })),
    remove: (payload) => {
      const id = String((payload as { sessionId?: unknown }).sessionId ?? '')
      return { removed: sessions.delete(id) }
    },
    describe: () => ({ capability: 'session-custom', version: '1.0.0' }),
  },
  async onReady(runtime) {
    if (!runtime.has('session')) return
    await attachToHub(
      runtime.client('session'),
      { name: 'custom', owner: 'session-custom', binding: runtime.binding() },
      'session-custom',
    )
  },
})
EOF

OUT3=$(printf '/storage\n/clear custom\n你好\n/storage\n/sessions\n/convert jsonl\n/storage\n/sessions\n' |
  XATION_HOME="$TMP/home-custom" XATION_SESSION_DIR="$TMP/sessions-custom" XATION_SESSION_TREE_DIR="$TMP/tree-custom" \
  "$BIN" boot --runtime node --console channel-terminal "$ASSEMBLY" 2>&1)
printf '%s\n' "$OUT3"

printf '%s' "$OUT3" | grep -q 'Available: custom, linear, tree'
printf '%s' "$OUT3" | grep -q 'Started new session.*(custom)'
printf '%s' "$OUT3" | grep -q 'Current session: custom'
printf '%s' "$OUT3" | grep -q '\[custom\]'
printf '%s' "$OUT3" | grep -q 'from custom to linear'
printf '%s' "$OUT3" | grep -q 'Current session: linear'
printf '开放登记：未知第三方会话存储插件零改动接入 session-router 并支持转换\n'
