import fs from 'node:fs'
import path from 'node:path'
import { build } from 'esbuild'

async function bundlePlugin(name, root, target) {
  const source = path.join(root, 'plugins', name)
  if (!fs.existsSync(source)) {
    throw new Error(`找不到插件源码 ${name}。下一步：检查 tools/default-plugins.json 与 tools/dist-presets.json`)
  }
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
  if (name === 'channel-terminal') {
    fs.cpSync(path.join(source, 'themes'), path.join(target, 'themes'), { recursive: true })
  }
  return manifest
}

function loadPresets(root) {
  return JSON.parse(fs.readFileSync(path.join(root, 'tools', 'dist-presets.json'), 'utf8'))
}

function resolvePluginList(root, presetName, preset) {
  const defaults = JSON.parse(
    fs.readFileSync(path.join(root, 'tools', 'default-plugins.json'), 'utf8'),
  )
  const replace = preset.replace ?? {}
  const resolved = []
  const seen = new Set()
  const push = (name) => {
    if (seen.has(name)) return
    seen.add(name)
    resolved.push(name)
  }

  for (const name of defaults) {
    push(replace[name] ?? name)
  }
  for (const name of preset.add ?? []) {
    push(name)
  }

  const providers = new Map()
  for (const name of resolved) {
    const manifestPath = path.join(root, 'plugins', name, 'manifest.json')
    if (!fs.existsSync(manifestPath)) {
      throw new Error(`预设 ${presetName} 引用了不存在的插件 ${name}。下一步：检查 tools/dist-presets.json`)
    }
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
    for (const capability of Object.keys(manifest.provides ?? {})) {
      const owner = providers.get(capability)
      if (owner !== undefined) {
        throw new Error(
          `预设 ${presetName} 中能力 ${capability} 冲突：${owner} 与 ${name}。下一步：检查 tools/dist-presets.json`,
        )
      }
      providers.set(capability, name)
    }
  }

  return resolved
}

const args = process.argv.slice(2)

if (args[0] === '--plugins-pack') {
  const [, outDir, root] = args
  if (!outDir || !root) {
    console.error('用法：node tools/bundle-dist.mjs --plugins-pack <输出目录> <仓库根>')
    process.exit(2)
  }
  const config = loadPresets(root)
  fs.rmSync(outDir, { recursive: true, force: true })
  fs.mkdirSync(outDir, { recursive: true })
  for (const name of config.optionalPack) {
    await bundlePlugin(name, root, path.join(outDir, name))
  }
  const readme = [
    'Xation Optional Plugins Pack',
    '============================',
    '',
    'Included plugins:',
    ...config.optionalPack.map((name) => `- ${name}`),
    '',
    'Install a plugin from this directory inside Xation:',
    '  /market install <path-to-plugin-folder>',
    '',
    'Or copy a plugin folder into ~/.xation/plugins/ and restart Xation.',
    'If you are installing an alternative model backend alongside model-openai,',
    'make sure model-router is installed (included in standard/anthropic/full/echo).',
    '',
  ].join('\n')
  fs.writeFileSync(path.join(outDir, 'README.txt'), readme)
  process.exit(0)
}

const [home, root, presetName = 'standard'] = args
if (!home || !root) {
  console.error('用法：node tools/bundle-dist.mjs <数据根> <仓库根> [预设名]。下一步：由 build-dist 调用')
  process.exit(2)
}

const config = loadPresets(root)
const preset = config.presets[presetName]
if (preset === undefined) {
  const names = Object.keys(config.presets).join(', ')
  console.error(`未知预设：${presetName}（可选：${names}）。下一步：检查 XATION_PRESET 参数`)
  process.exit(2)
}

const pluginNames = resolvePluginList(root, presetName, preset)
const plugins = path.join(home, 'plugins')
fs.mkdirSync(plugins, { recursive: true })

for (const name of pluginNames) {
  await bundlePlugin(name, root, path.join(plugins, name))
}

const loop = path.join(root, 'plugins', 'loop-basic')
fs.copyFileSync(path.join(loop, 'system.default.md'), path.join(home, 'system.md'))

const channel = path.join(root, 'plugins', 'channel-terminal')
fs.copyFileSync(path.join(channel, 'tui.json'), path.join(home, 'tui.json'))
fs.copyFileSync(path.join(channel, 'tui.schema.json'), path.join(home, 'tui.schema.json'))

if (preset.settings !== undefined) {
  fs.writeFileSync(path.join(home, 'settings.json'), `${JSON.stringify(preset.settings, null, 2)}\n`)
}
