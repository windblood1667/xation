#!/bin/sh
set -e

ROOT=$(cd "$(dirname "$0")/.." && pwd)
WORK=$(mktemp -d /tmp/xation-ui.XXXXXX)
BIN=$(mktemp /tmp/xation-ui-bin.XXXXXX)
trap 'rm -f "$BIN"; rm -rf "$WORK"' EXIT

"$ROOT/tools/go.sh" -C "$ROOT/kernel" build -o "$BIN" ./cmd/xation

mkdir -p "$WORK/plugins/probe"
mkdir -p "$WORK/run" "$WORK/home"
cp -R "$ROOT/sdk" "$WORK/sdk"
cp -R "$ROOT/tui" "$WORK/tui"
ln -s "$ROOT/plugins/ui-hub" "$WORK/plugins/ui-hub"
ln -s "$ROOT/plugins/job-runner" "$WORK/plugins/job-runner"
ln -s "$ROOT/plugins/events" "$WORK/plugins/events"
ln -s "$ROOT/plugins/usage-calendar" "$WORK/plugins/usage-calendar"

cat > "$WORK/plugins/probe/manifest.json" <<'JSON'
{
  "name": "probe",
  "version": "0.0.1",
  "main": "index.mjs",
  "provides": { "channel": "1.0.0" },
  "requires": { "ui": "^1.0.0", "jobs": "^1.0.0" }
}
JSON

cat > "$WORK/plugins/probe/index.mjs" <<'JS'
import { pathToFileURL } from 'node:url'

const { serve } = await import(pathToFileURL(`${process.env.PROBE_SDK}/src/index.ts`).href)
const runtime = await serve({
  name: 'probe',
  version: '0.0.1',
  provides: { channel: '1.0.0' },
  requires: { ui: '^1.0.0', jobs: '^1.0.0' },
  methods: {},
})
const ui = runtime.client('ui')
const jobs = runtime.client('jobs')

async function waitFor(check, label) {
  const deadline = Date.now() + 5000
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > deadline) throw new Error(`等待 ${label} 超时`)
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

await waitFor(async () => {
  const snapshot = await ui.call('snapshot', {})
  return (
    snapshot.components.some((component) => component.id === 'job-runner.jobs') &&
    snapshot.components.some((component) => component.id === 'usage-calendar.month')
  )
}, 'plugin UI registrations')

await jobs.call('start', {
  command: `"${process.execPath}" -e "setTimeout(() => {}, 10000)"`,
})

const running = await waitFor(async () => {
  const snapshot = await ui.call('snapshot', {})
  const component = snapshot.components.find((item) => item.id === 'job-runner.jobs')
  const variable = snapshot.variables.find((item) => item.id === 'job-runner.running')
  return component !== undefined && variable?.value === '1' ? { snapshot, component } : null
}, 'running job')

const invoked = await ui.call('invoke', {
  componentId: 'job-runner.jobs',
  actionId: 'stop-latest',
})
if (invoked.delivered !== 1) throw new Error('UI 操作没有送达提供者')

await waitFor(async () => {
  const snapshot = await ui.call('snapshot', {})
  const component = snapshot.components.find((item) => item.id === 'job-runner.jobs')
  return component?.body.includes('stopped') === true
}, 'stopped job update')

process.stdout.write('UI contribution registered and invoked\n')
runtime.close()
process.exit(0)
JS

OUTPUT=$(PROBE_SDK="$ROOT/sdk" XATION_HOME="$WORK/home" XDG_RUNTIME_DIR="$WORK/run" "$BIN" boot --runtime node --console probe "$WORK/plugins" 2>&1)
printf '%s\n' "$OUTPUT"
printf '%s' "$OUTPUT" | grep -q 'UI contribution registered and invoked'
printf '插件组件注册、快照更新和动作回传通过\n'
