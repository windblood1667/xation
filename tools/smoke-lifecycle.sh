#!/bin/sh
set -e

ROOT=$(cd "$(dirname "$0")/.." && pwd)
BIN=$(mktemp -t xation-lifecycle-kernel.XXXXXX)
WORK=$(mktemp -d -t xation-lifecycle-work.XXXXXX)
HOME_DIR=$(mktemp -d -t xation-lifecycle-home.XXXXXX)
trap 'rm -f "$BIN"; rm -rf "$WORK" "$HOME_DIR"' EXIT

cp -R "$ROOT/sdk" "$WORK/sdk"
ASSEMBLY="$WORK/plugins"
mkdir -p "$ASSEMBLY"
for plugin in events market-local model-router model-echo session-router session-jsonl settings-file policy-basic tool-hub loop-basic workspace-ops; do
  ln -s "$ROOT/plugins/$plugin" "$ASSEMBLY/$plugin"
done

PROBE="$ASSEMBLY/lifecycle-probe"
mkdir -p "$PROBE"
cat > "$PROBE/manifest.json" <<'JSON'
{
  "name": "lifecycle-probe",
  "version": "1.0.0",
  "main": "index.ts",
  "provides": { "channel": "1.0.0" },
  "requires": {
    "host": "^1.0.0",
    "market": "^1.0.0",
    "workspace": "^1.0.0"
  }
}
JSON
cat > "$PROBE/index.ts" <<'TS'
import assert from 'node:assert/strict'
import { serve } from '../../sdk/src/index.ts'

const runtime = await serve({
  name: 'lifecycle-probe',
  version: '1.0.0',
  provides: { channel: '1.0.0' },
  requires: { host: '^1.0.0', market: '^1.0.0', workspace: '^1.0.0' },
  methods: {},
})

const host = runtime.client('host')
const market = runtime.client('market')
const workspace = runtime.client('workspace')

async function stateOf(name: string): Promise<string> {
  const list = (await host.call('status', {})) as Array<{ name: string; state: string }>
  return list.find((entry) => entry.name === name)?.state ?? 'missing'
}

async function waitFor(name: string, want: string, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if ((await stateOf(name)) === want) return
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  assert.equal(await stateOf(name), want, `${name} did not reach ${want}`)
}

assert.equal(await stateOf('lifecycle-probe'), 'active')
assert.equal(await stateOf('market-local'), 'standby')
assert.equal(await stateOf('workspace-ops'), 'standby')
process.stdout.write('initial-standby ok\n')

const firstList = (await market.call('list', {})) as Array<{ name: string }>
assert.ok(Array.isArray(firstList) && firstList.length > 0)
assert.equal(await stateOf('market-local'), 'active')

await waitFor('market-local', 'standby')

const secondList = (await market.call('list', {})) as Array<{ name: string }>
assert.ok(Array.isArray(secondList) && secondList.length > 0)
assert.equal(await stateOf('market-local'), 'active')

const ws = (await workspace.call('current', {})) as { workspace?: string }
assert.ok(typeof ws.workspace === 'string' && ws.workspace.length > 0)
assert.equal(await stateOf('workspace-ops'), 'active')

await new Promise((resolve) => setTimeout(resolve, 350))
assert.equal(await stateOf('workspace-ops'), 'active')

process.stdout.write('lifecycle-probe ok\n')
runtime.close()
TS

"$ROOT/tools/go.sh" -C "$ROOT/kernel" build -o "$BIN" ./cmd/xation

OUTPUT=$(XATION_HOME="$HOME_DIR" XATION_IDLE_RETIRE_MS=150 "$BIN" boot --runtime node --console lifecycle-probe "$ASSEMBLY" 2>&1)
printf '%s\n' "$OUTPUT"

printf '%s' "$OUTPUT" | grep -q 'initial-standby ok'
printf '%s' "$OUTPUT" | grep -q '○ workspace-ops@0.1.0（standby）'
printf '%s' "$OUTPUT" | grep -q '✓ lifecycle-probe@1.0.0（active）'
printf '%s' "$OUTPUT" | grep -q 'lifecycle-probe ok'
printf '%s' "$OUTPUT" | grep -q '已全部退出'
