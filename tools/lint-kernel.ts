import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..')
const KERNEL_SRC = join(ROOT, 'packages/kernel/src')
const KERNEL_PACKAGE = join(ROOT, 'packages/kernel/package.json')

const BANNED_WORDS = /\b(llm|tool|prompt|token|model|session|openai|anthropic|message|stream)\b/i
const ALLOWED_DEPENDENCIES = new Set(['semver'])
const MAX_TOTAL_LINES = 400
const MAX_FILE_LINES = 150

interface Finding {
  readonly rule: string
  readonly location: string
  readonly advice: string
}

function walk(directory: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) {
      files.push(...walk(path))
    } else if (entry.name.endsWith('.ts')) {
      files.push(path)
    }
  }
  return files
}

function countCodeLines(source: string): number {
  let insideBlock = false
  let count = 0

  for (const raw of source.split('\n')) {
    let line = raw

    if (insideBlock) {
      const end = line.indexOf('*/')
      if (end === -1) continue
      line = line.slice(end + 2)
      insideBlock = false
    }

    const start = line.indexOf('/*')
    if (start !== -1 && line.indexOf('*/', start) === -1) {
      line = line.slice(0, start)
      insideBlock = true
    }

    const trimmed = line.trim()
    if (trimmed === '' || trimmed.startsWith('//')) continue
    count += 1
  }

  return count
}

function checkBannedWords(files: readonly string[]): Finding[] {
  const findings: Finding[] = []

  for (const file of files) {
    const lines = readFileSync(file, 'utf8').split('\n')
    lines.forEach((line, index) => {
      const match = BANNED_WORDS.exec(line)
      if (match === null) return
      findings.push({
        rule: '禁词',
        location: `${relative(ROOT, file)}:${index + 1}`,
        advice: `出现「${match[1]}」。业务概念只能住在契约或插件里；内核改用中性的说法，或者把这段逻辑移到插件。`,
      })
    })
  }

  return findings
}

function checkLineBudget(files: readonly string[]): Finding[] {
  const findings: Finding[] = []
  let total = 0

  for (const file of files) {
    const lines = countCodeLines(readFileSync(file, 'utf8'))
    total += lines
    if (lines > MAX_FILE_LINES) {
      findings.push({
        rule: '单文件预算',
        location: relative(ROOT, file),
        advice: `${lines} 行，超过 ${MAX_FILE_LINES}。按职责拆文件，或把一段逻辑移出内核。`,
      })
    }
  }

  if (total > MAX_TOTAL_LINES) {
    findings.push({
      rule: '内核总预算',
      location: 'packages/kernel/src',
      advice: `${total} 行，超过 ${MAX_TOTAL_LINES}。先做减法：能变成插件的能力就移出去。`,
    })
  }

  return findings
}

function checkDependencies(): Finding[] {
  const manifest = JSON.parse(readFileSync(KERNEL_PACKAGE, 'utf8')) as {
    dependencies?: Record<string, string>
  }

  return Object.keys(manifest.dependencies ?? {})
    .filter((name) => !ALLOWED_DEPENDENCIES.has(name))
    .map((name) => ({
      rule: '运行时依赖',
      location: 'packages/kernel/package.json',
      advice: `内核不允许依赖 ${name}。要么去掉，要么在 AGENTS.md 登记理由。`,
    }))
}

function checkImports(files: readonly string[]): Finding[] {
  const findings: Finding[] = []
  const specifier = /(?:from\s+|import\s*)['"]([^'"]+)['"]/g

  for (const file of files) {
    const source = readFileSync(file, 'utf8')
    for (const match of source.matchAll(specifier)) {
      const target = match[1]
      if (target === undefined) continue

      if (target.startsWith('@plugagent/plugin-')) {
        findings.push({
          rule: '导入边界',
          location: relative(ROOT, file),
          advice: `内核不得引用插件 ${target}。需要这项能力时，让插件通过登记簿把自己交上来。`,
        })
      }

      if (target.startsWith('.')) {
        const resolved = resolve(file, '..', target)
        if (!resolved.startsWith(KERNEL_SRC)) {
          findings.push({
            rule: '导入边界',
            location: relative(ROOT, file),
            advice: `相对导入越出内核目录（${target}）。把需要的东西放在内核里，或者通过能力交换。`,
          })
        }
      }
    }
  }

  return findings
}

const files = walk(KERNEL_SRC)
const findings = [
  ...checkBannedWords(files),
  ...checkLineBudget(files),
  ...checkDependencies(),
  ...checkImports(files),
]

const total = files.reduce((sum, file) => sum + countCodeLines(readFileSync(file, 'utf8')), 0)

if (findings.length === 0) {
  console.log(`✓ 内核纯度检查通过（${files.length} 个文件，${total}/${MAX_TOTAL_LINES} 行）`)
} else {
  for (const finding of findings) {
    console.error(`✗ ${finding.rule} ${finding.location}`)
    console.error(`  修复建议：${finding.advice}`)
  }
  console.error(`内核纯度检查失败：${findings.length} 处问题`)
  process.exitCode = 1
}
