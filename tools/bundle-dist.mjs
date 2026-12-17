import fs from 'node:fs'
import path from 'node:path'
import { build } from 'esbuild'

const [home, root] = process.argv.slice(2)
if (!home || !root) {
  console.error('用法：node tools/bundle-dist.mjs <数据根> <仓库根>。下一步：由 build-dist 调用')
  process.exit(2)
}

const plugins = path.join(home, 'plugins')
const sources = [
  ['diagnostics', path.join(root, 'plugins', 'diagnostics')],
  ['events', path.join(root, 'plugins', 'events')],
  ['intro', path.join(root, 'plugins', 'intro')],
  ['settings-file', path.join(root, 'plugins', 'settings-file')],
  ['job-runner', path.join(root, 'plugins', 'job-runner')],
  ['tool-fs', path.join(root, 'plugins', 'tool-fs')],
  ['tool-mcp', path.join(root, 'plugins', 'tool-mcp')],
  ['tool-web', path.join(root, 'plugins', 'tool-web')],
  ['tool-cmd', path.join(root, 'plugins-official', 'tool-cmd')],
  ['tool-hub', path.join(root, 'plugins', 'tool-hub')],
  ['session-jsonl', path.join(root, 'plugins', 'session-jsonl')],
  ['session-router', path.join(root, 'plugins', 'session-router')],
  ['channel-terminal', path.join(root, 'plugins', 'channel-terminal')],
  ['loop-basic', path.join(root, 'plugins', 'loop-basic')],
  ['policy-basic', path.join(root, 'plugins', 'policy-basic')],
  ['model-openai', path.join(root, 'plugins-official', 'model-openai')],
]

fs.mkdirSync(plugins, { recursive: true })

for (const [name, source] of sources) {
  const target = path.join(plugins, name)
  fs.mkdirSync(target, { recursive: true })

  await build({
    entryPoints: [path.join(source, 'index.ts')],
    outfile: path.join(target, 'index.mjs'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    logLevel: 'silent',
  })

  const manifest = JSON.parse(fs.readFileSync(path.join(source, 'manifest.json'), 'utf8'))
  manifest.main = 'index.mjs'
  fs.writeFileSync(path.join(target, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)

  if (name === 'loop-basic') {
    fs.copyFileSync(path.join(source, 'system.default.md'), path.join(target, 'system.default.md'))
  }
}

const loop = path.join(root, 'plugins', 'loop-basic')
fs.copyFileSync(path.join(loop, 'system.default.md'), path.join(home, 'system.md'))

const channel = path.join(root, 'plugins', 'channel-terminal')
fs.copyFileSync(path.join(channel, 'tui.json'), path.join(home, 'tui.json'))
fs.copyFileSync(path.join(channel, 'tui.schema.json'), path.join(home, 'tui.schema.json'))
