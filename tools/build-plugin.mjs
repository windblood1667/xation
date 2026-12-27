import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const [name, homeArg] = process.argv.slice(2)
if (!name) {
  console.error('用法：node tools/build-plugin.mjs <插件名> [数据根]。下一步：插件名用目录名，例如 session-tree')
  process.exit(2)
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const home = path.resolve(homeArg ?? process.env['XATION_HOME'] ?? path.join(os.homedir(), '.xation'))
const source = path.join(root, 'plugins', name)
if (!fs.existsSync(path.join(source, 'manifest.json'))) {
  console.error(
    `找不到插件 ${name}。下一步：确认 plugins/ 下有同名目录和 manifest.json`,
  )
  process.exit(2)
}

const target = path.join(home, 'plugins', name)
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

for (const extra of ['system.default.md', 'tui.json', 'tui.schema.json']) {
  const from = path.join(source, extra)
  if (fs.existsSync(from)) fs.copyFileSync(from, path.join(target, extra))
}

const themes = path.join(source, 'themes')
if (fs.existsSync(themes)) {
  fs.cpSync(themes, path.join(target, 'themes'), { recursive: true })
}

console.log(`已构建 ${name} → ${target}`)
