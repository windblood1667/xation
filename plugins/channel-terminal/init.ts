import fs from 'node:fs'
import path from 'node:path'

export function initProjectMemory(workspace: string): string {
  const target = path.join(workspace, 'XATION.md')
  if (fs.existsSync(target)) {
    return `XATION.md 已存在：${target}。没有覆盖`
  }

  let entries: string[] = []
  try {
    entries = fs
      .readdirSync(workspace, { withFileTypes: true })
      .filter(
        (entry) =>
          !entry.name.startsWith('.') &&
          entry.name !== 'node_modules' &&
          entry.name !== 'dist' &&
          entry.name !== 'build',
      )
      .map((entry) => `${entry.name}${entry.isDirectory() ? '/' : ''}`)
      .slice(0, 24)
  } catch {
    return `读不到目录：${workspace}。下一步：确认路径存在且可读`
  }

  const detected: string[] = []
  const commands: string[] = []
  const packageFile = path.join(workspace, 'package.json')
  if (fs.existsSync(packageFile)) {
    detected.push('Node / TypeScript')
    try {
      const parsed = JSON.parse(fs.readFileSync(packageFile, 'utf8')) as {
        scripts?: Record<string, string>
      }
      if (parsed.scripts?.['test'] !== undefined) commands.push(`- 测试：${parsed.scripts['test']}`)
      if (parsed.scripts?.['build'] !== undefined) commands.push(`- 构建：${parsed.scripts['build']}`)
      if (parsed.scripts?.['dev'] !== undefined) commands.push(`- 开发：${parsed.scripts['dev']}`)
    } catch {
      detected.push('package.json 无法解析')
    }
  }
  if (fs.existsSync(path.join(workspace, 'go.mod'))) detected.push('Go')
  if (fs.existsSync(path.join(workspace, 'pyproject.toml'))) detected.push('Python')
  if (fs.existsSync(path.join(workspace, 'Cargo.toml'))) detected.push('Rust')
  if (fs.existsSync(path.join(workspace, 'README.md'))) detected.push('README')

  const content = [
    '# 项目约定',
    '',
    '由 `/init` 生成；按项目实际情况修改。',
    '',
    '## 项目概览',
    '',
    `- 路径：${workspace}`,
    `- 识别到：${detected.length > 0 ? detected.join('、') : '未识别语言标记'}`,
    '',
    '## 常用命令',
    '',
    ...(commands.length > 0 ? commands : ['- 还没有从 package.json 识别到 script']),
    '',
    '## 目录',
    '',
    ...entries.map((entry) => `- ${entry}`),
    '',
    '## 规则',
    '',
    '- 修改前先读相关文件。',
    '- 修改后运行对应测试；不能运行时说明原因。',
    '- 不确定就提问，不要猜。',
    '',
  ].join('\n')

  try {
    fs.writeFileSync(target, content, 'utf8')
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    return `写不了 XATION.md：${reason}。下一步：检查目录权限`
  }
  return `已生成 ${target}，可以继续编辑`
}
