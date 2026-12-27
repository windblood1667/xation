import fs from 'node:fs'
import path from 'node:path'

interface Manifest {
  readonly name: string
  readonly version: string
  readonly provides?: Record<string, string>
  readonly requires?: Record<string, string>
  readonly config?: Record<string, unknown>
}

interface Loaded {
  readonly area: string
  readonly dir: string
  readonly manifest: Manifest
}

function walk(directory: string): string[] {
  const files: string[] = []

  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'test') continue
    const full = path.join(directory, entry.name)

    if (entry.isDirectory()) files.push(...walk(full))
    else if (entry.name.endsWith('.ts')) files.push(full)
  }

  return files
}

function collect(root: string): Loaded[] {
  const found: Loaded[] = []
  const base = path.resolve(root, 'plugins')
  if (!fs.existsSync(base)) return found

  for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const manifestPath = path.join(base, entry.name, 'manifest.json')
    if (!fs.existsSync(manifestPath)) continue
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Manifest
    found.push({ area: 'plugins', dir: path.join(base, entry.name), manifest })
  }

  return found
}

function readTree(directory: string): Map<string, string> {
  const files = new Map<string, string>()

  function visit(current: string): void {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.DS_Store') continue
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) {
        visit(full)
        continue
      }
      if (!entry.isFile()) continue
      const relative = path.relative(directory, full).split(path.sep).join('/')
      files.set(relative, fs.readFileSync(full, 'utf8'))
    }
  }

  visit(directory)
  return files
}

function differingFiles(left: Map<string, string>, right: Map<string, string>): string[] {
  const differences = new Set<string>()
  for (const [file, content] of left) {
    if (right.get(file) !== content) differences.add(file)
  }
  for (const file of right.keys()) {
    if (!left.has(file)) differences.add(file)
  }
  return [...differences].sort()
}

const root = process.argv[2] ?? '.'
const plugins = collect(root)
const pluginNames = plugins.map((plugin) => plugin.manifest.name)

let failures = 0

function fail(message: string, advice: string): void {
  failures += 1
  console.error(`✗ ${message}`)
  console.error(`  修复建议：${advice}`)
}

// 1. 能力图：基础集里不能有两个实现；requires 必须有人提供。
const BUILTINS: Readonly<Record<string, string>> = { host: '1.0.0' }
const providers = new Map<string, string[]>()
for (const capability of Object.keys(BUILTINS)) providers.set(capability, ['(内核自带)'])

for (const plugin of plugins) {
  for (const capability of Object.keys(plugin.manifest.provides ?? {})) {
    const list = providers.get(capability) ?? []
    list.push(plugin.manifest.name)
    providers.set(capability, list)
  }
}

const defaultListPath = path.resolve(root, 'tools', 'default-plugins.json')
if (fs.existsSync(defaultListPath)) {
  const defaultNames = new Set(JSON.parse(fs.readFileSync(defaultListPath, 'utf8')) as string[])
  const defaultProviders = new Map<string, string[]>()

  for (const name of defaultNames) {
    if (!pluginNames.includes(name)) {
      fail(
        `默认发行清单引用了不存在的插件 ${name}`,
        '在 tools/default-plugins.json 里删除它，或把插件源码放进 plugins/',
      )
    }
  }

  for (const plugin of plugins) {
    if (!defaultNames.has(plugin.manifest.name)) continue
    for (const capability of Object.keys(plugin.manifest.provides ?? {})) {
      const list = defaultProviders.get(capability) ?? []
      list.push(plugin.manifest.name)
      defaultProviders.set(capability, list)
    }
  }

  for (const [capability, names] of defaultProviders) {
    if (names.length <= 1) continue
    fail(
      `默认发行集里能力 ${capability} 被多个插件提供：${names.join(', ')}`,
      '默认发行集同一时间只能有一个实现；请在 tools/default-plugins.json 里二选一',
    )
  }
}

for (const plugin of plugins) {
  for (const capability of Object.keys(plugin.manifest.requires ?? {})) {
    if (providers.has(capability)) continue
    fail(
      `插件 ${plugin.manifest.name} 需要 ${capability}，但没有任何插件提供`,
      '把提供者放进同一个插件目录，或去掉这条 requires',
    )
  }
}

// 2. 契约归属：每个插件自带副本，不再有仓库级公共契约。
const publicContracts = path.resolve(root, 'contracts')
if (fs.existsSync(publicContracts)) {
  fail(
    '仓库根目录仍有公共契约 contracts/',
    '把契约副本放进使用它的插件自己的 contracts/ 目录，再删除公共目录',
  )
}

const contractCopies = new Map<string, Array<{ readonly plugin: string; readonly dir: string }>>()

for (const plugin of plugins) {
  const contractsDir = path.join(plugin.dir, 'contracts')
  if (!fs.existsSync(contractsDir)) continue

  for (const entry of fs.readdirSync(contractsDir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) {
      fail(
        `插件 ${plugin.manifest.name} 的契约 ${entry.name} 是符号链接`,
        '复制一份真实契约到该插件自己的 contracts/ 目录，避免依赖公共目录',
      )
      continue
    }
    if (!entry.isDirectory()) continue
    const copies = contractCopies.get(entry.name) ?? []
    copies.push({ plugin: plugin.manifest.name, dir: path.join(contractsDir, entry.name) })
    contractCopies.set(entry.name, copies)
  }
}

for (const [capability, copies] of contractCopies) {
  const baseline = copies[0]
  if (baseline === undefined || copies.length < 2) continue
  const baselineFiles = readTree(baseline.dir)

  for (const copy of copies.slice(1)) {
    const differences = differingFiles(baselineFiles, readTree(copy.dir))
    if (differences.length === 0) continue
    fail(
      `同名契约 ${capability} 在 ${baseline.plugin} 与 ${copy.plugin} 之间不一致：${differences.join('、')}`,
      '同名能力必须携带同一份契约；若形状或行为不同，请改用独立能力名，并由兼容层插件桥接',
    )
  }
}

// 3. 源码规则：未使用的泛型参数、空成员、按实现名特判。
const codeTargets = ['sdk', 'plugins', 'tui']
  .map((name) => path.resolve(root, name))
  .filter((directory) => fs.existsSync(directory))

const GENERIC_DECL = /\b(?:function|const|let|interface|type|class)\s+([A-Za-z0-9_$]+)\s*<([^>]+)>/g
const UNSUPPORTED = /throw\s+new\s+Error\(\s*['"`][^'"`]*(not implemented|unsupported|todo)/i

function escape(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

for (const target of codeTargets) {
  for (const file of walk(target)) {
    const source = fs.readFileSync(file, 'utf8')
    const relative = path.relative(root, file)

    for (const match of source.matchAll(GENERIC_DECL)) {
      const params = (match[2] ?? '')
        .split(',')
        .map((part) => part.trim().split(/[:\s=]/)[0] ?? '')
        .filter((part) => part.length > 0)

      for (const param of params) {
        const uses = source.match(new RegExp(`\\b${escape(param)}\\b`, 'g'))?.length ?? 0
        if (uses <= 1) {
          fail(
            `未使用的泛型参数 ${param}（${relative}）`,
            '删掉参数，等第二个实参真的出现再加回来',
          )
        }
      }
    }

    const lines = source.split('\n')
    lines.forEach((line, index) => {
      if (UNSUPPORTED.test(line)) {
        fail(`${relative}:${index + 1} 空成员：抛 not implemented / unsupported`, '要么实现，要么删掉这个成员')
      }

      for (const name of pluginNames) {
        const branch = new RegExp(`[=!]==?\\s*['"\`]${escape(name)}['"\`]`)
        if (branch.test(line)) {
          fail(`${relative}:${index + 1} 按具体插件名 ${name} 特判`, '按能力名或分类判断，不要认具体实现')
        }
      }
    })
  }
}

// 4. 配置项：每个声明的配置键，测试里必须出现至少两种取值（config.<key>.<value>）。
let configured = 0

for (const plugin of plugins) {
  const config = plugin.manifest.config
  if (config === undefined) continue

  const testDir = path.join(plugin.dir, 'test')
  const tests = fs.existsSync(testDir)
    ? fs
        .readdirSync(testDir)
        .filter((name) => name.endsWith('.ts'))
        .map((name) => fs.readFileSync(path.join(testDir, name), 'utf8'))
    : []

  for (const key of Object.keys(config)) {
    configured += 1
    const pattern = new RegExp(`config\\.${escape(key)}\\.([A-Za-z0-9_-]+)`, 'g')
    const values = new Set<string>()

    for (const source of tests) {
      for (const match of source.matchAll(pattern)) {
        values.add(match[1] ?? '')
      }
    }

    if (values.size < 2) {
      fail(
        `配置项 ${plugin.manifest.name}.${key} 只有 ${values.size} 种取值被测试覆盖`,
        `至少覆盖两种取值，用例名写成 config.${key}.<value>`,
      )
    }
  }
}

if (failures === 0) {
  console.log(
    `✓ 通用化检查通过（${plugins.length} 个插件，${providers.size} 个能力，${configured} 个配置项）`,
  )
} else {
  console.error(`通用化检查失败：${failures} 处`)
  process.exitCode = 1
}
