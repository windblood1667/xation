import fs from 'node:fs'
import path from 'node:path'

interface Manifest {
  readonly name: string
  readonly version: string
  readonly provides?: Record<string, string>
  readonly requires?: Record<string, string>
}

interface Loaded {
  readonly area: string
  readonly dir: string
  readonly manifest: Manifest
}

function collect(root: string): Loaded[] {
  const found: Loaded[] = []

  for (const area of ['plugins', 'plugins-official']) {
    const base = path.resolve(root, area)
    if (!fs.existsSync(base)) continue

    for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const manifestPath = path.join(base, entry.name, 'manifest.json')
      if (!fs.existsSync(manifestPath)) continue
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Manifest
      found.push({ area, dir: path.join(base, entry.name), manifest })
    }
  }

  return found
}

const root = process.argv[2] ?? '.'
const plugins = collect(root)

// 内核自带的只读能力：插件可以 requires，但不能 provides。
const BUILTINS: Readonly<Record<string, string>> = { host: '1.0.0' }

const providers = new Map<string, string[]>()
for (const capability of Object.keys(BUILTINS)) {
  providers.set(capability, ['(内核自带)'])
}
const providersByArea = new Map<string, Map<string, string[]>>()

for (const plugin of plugins) {
  for (const capability of Object.keys(plugin.manifest.provides ?? {})) {
    const list = providers.get(capability) ?? []
    list.push(plugin.manifest.name)
    providers.set(capability, list)

    const areaMap = providersByArea.get(plugin.area) ?? new Map<string, string[]>()
    const areaList = areaMap.get(capability) ?? []
    areaList.push(plugin.manifest.name)
    areaMap.set(capability, areaList)
    providersByArea.set(plugin.area, areaMap)
  }
}

let failures = 0

// plugins/ 是真正会被一起加载的基础集，必须唯一；
// plugins-official/ 是可选取舍的目录，允许存在多个同类实现。
const baseSet = providersByArea.get('plugins')
if (baseSet !== undefined) {
  for (const [capability, names] of baseSet) {
    if (names.length <= 1) continue
    failures += 1
    console.error(`✗ 基础集里能力 ${capability} 被多个插件提供：${names.join(', ')}`)
    console.error('  修复建议：基础集同一时间只能有一个实现；换装请移走其中一个')
  }
}

for (const [capability, names] of providers) {
  if (names.length <= 1) continue
}

for (const plugin of plugins) {
  for (const capability of Object.keys(plugin.manifest.requires ?? {})) {
    if (providers.has(capability)) continue
    failures += 1
    console.error(`✗ 插件 ${plugin.manifest.name} 需要 ${capability}，但没有任何插件提供`)
    console.error('  修复建议：把提供者放进同一个插件目录，或去掉这条 requires')
  }
}

if (failures === 0) {
  console.log(`✓ 能力图检查通过（${plugins.length} 个插件，${providers.size} 个能力）`)
} else {
  console.error(`能力图检查失败：${failures} 处`)
  process.exitCode = 1
}
