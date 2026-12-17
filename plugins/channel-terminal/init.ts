import fs from 'node:fs'
import path from 'node:path'
import type { TuiLanguage } from '../../tui/src/index.ts'
import { terminalCopy } from './copy.ts'

export function initProjectMemory(workspace: string, language: TuiLanguage = 'en'): string {
  const copy = terminalCopy(language)
  const target = path.join(workspace, 'XATION.md')
  if (fs.existsSync(target)) {
    return copy.init.alreadyExists(target)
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
    return copy.init.directoryUnreadable(workspace)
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
      if (parsed.scripts?.['test'] !== undefined) commands.push(copy.init.scriptTest(parsed.scripts['test']))
      if (parsed.scripts?.['build'] !== undefined) commands.push(copy.init.scriptBuild(parsed.scripts['build']))
      if (parsed.scripts?.['dev'] !== undefined) commands.push(copy.init.scriptDev(parsed.scripts['dev']))
    } catch {
      detected.push(copy.init.packageUnreadable)
    }
  }
  if (fs.existsSync(path.join(workspace, 'go.mod'))) detected.push('Go')
  if (fs.existsSync(path.join(workspace, 'pyproject.toml'))) detected.push('Python')
  if (fs.existsSync(path.join(workspace, 'Cargo.toml'))) detected.push('Rust')
  if (fs.existsSync(path.join(workspace, 'README.md'))) detected.push('README')

  const content = [
    copy.init.title,
    '',
    copy.init.generatedNote,
    '',
    copy.init.overview,
    '',
    copy.init.path(workspace),
    copy.init.detected(
      detected.length > 0 ? detected.join(copy.common.listSeparator) : copy.init.undetected,
    ),
    '',
    copy.init.commands,
    '',
    ...(commands.length > 0 ? commands : [copy.init.noScripts]),
    '',
    copy.init.directory,
    '',
    ...entries.map((entry) => `- ${entry}`),
    '',
    copy.init.rules,
    '',
    copy.init.ruleRead,
    copy.init.ruleTest,
    copy.init.ruleAsk,
    '',
  ].join('\n')

  try {
    fs.writeFileSync(target, content, 'utf8')
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    return copy.init.writeFailed(reason)
  }
  return copy.init.generated(target)
}
