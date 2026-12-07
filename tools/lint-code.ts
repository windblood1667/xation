import fs from 'node:fs'
import path from 'node:path'

interface Rule {
  readonly name: string
  readonly pattern: RegExp
  readonly advice: string
}

const RULES: readonly Rule[] = [
  { name: '禁 any', pattern: /:\s*any\b/, advice: '用 unknown，再在边界处收窄' },
  { name: '禁 as any', pattern: /\bas\s+any\b/, advice: '同上：先收窄再断言' },
  { name: '禁 export *', pattern: /\bexport\s*\*/, advice: '显式列出导出，避免整包泄漏' },
  { name: '禁 console.*', pattern: /\bconsole\./, advice: '日志统一走通道或返回给调用方' },
  { name: '禁 @ts-ignore', pattern: /@ts-ignore/, advice: '修类型，不要压掉它' },
]

function walk(directory: string): string[] {
  const files: string[] = []

  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'test') continue

    const full = path.join(directory, entry.name)

    if (entry.isDirectory()) {
      files.push(...walk(full))
    } else if (entry.name.endsWith('.ts')) {
      files.push(full)
    }
  }

  return files
}

const root = process.argv[2] ?? '.'
const targets = ['sdk', 'plugins', 'plugins-official', 'tui']
  .map((name) => path.resolve(root, name))
  .filter((directory) => fs.existsSync(directory))

let failures = 0
let scanned = 0

for (const target of targets) {
  for (const file of walk(target)) {
    scanned += 1
    const lines = fs.readFileSync(file, 'utf8').split('\n')

    lines.forEach((line, index) => {
      for (const rule of RULES) {
        if (!rule.pattern.test(line)) continue
        failures += 1
        console.error(`✗ ${rule.name} ${path.relative(root, file)}:${index + 1}`)
        console.error(`  修复建议：${rule.advice}`)
      }
    })
  }
}

if (failures === 0) {
  console.log(`✓ 代码规则通过（${scanned} 个文件）`)
} else {
  console.error(`代码规则检查失败：${failures} 处`)
  process.exitCode = 1
}
