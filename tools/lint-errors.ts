import fs from 'node:fs'
import path from 'node:path'

const TARGETS = ['sdk', 'plugins', 'plugins-official', 'tui']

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

function blockAfter(source: string, start: number): string {
  let depth = 1
  let index = start

  while (index < source.length && depth > 0) {
    if (source[index] === '{') depth += 1
    if (source[index] === '}') depth -= 1
    index += 1
  }

  return source.slice(start, Math.max(start, index - 1))
}

const root = process.argv[2] ?? '.'
let failures = 0
let scanned = 0

for (const target of TARGETS) {
  const directory = path.resolve(root, target)
  if (!fs.existsSync(directory)) continue

  for (const file of walk(directory)) {
    scanned += 1
    const source = fs.readFileSync(file, 'utf8')

    for (const match of source.matchAll(/catch\s*(?:\([^)]*\))?\s*\{/g)) {
      const start = (match.index ?? 0) + match[0].length
      const body = blockAfter(source, start)
      const stripped = body.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '').trim()
      const hasComment = /\/\/|\/\*/.test(body)

      if (stripped.length === 0 && !hasComment) {
        const line = source.slice(0, match.index).split('\n').length
        failures += 1
        console.error(`✗ 空 catch ${path.relative(root, file)}:${line}`)
        console.error('  修复建议：记录并降级、转换后重抛，或写清为什么可以忽略')
      }
    }

    for (const match of source.matchAll(/throw\s+new\s+Error\(/g)) {
      const start = match.index ?? 0
      const window = source.slice(start, start + 240)
      if (window.includes('下一步')) continue

      const line = source.slice(0, start).split('\n').length
      failures += 1
      console.error(`✗ 裸错误信息缺下一步 ${path.relative(root, file)}:${line}`)
      console.error('  修复建议：写成「谁失败、失败什么、下一步怎么办」，或用具名错误类型')
    }
  }
}

if (failures === 0) {
  console.log(`✓ 异常规则通过（${scanned} 个文件）`)
} else {
  console.error(`异常规则检查失败：${failures} 处`)
  process.exitCode = 1
}
