import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const script = process.argv[2]
if (script === undefined) {
  console.error('用法：node tools/run-shell.mjs <脚本>。下一步：给出一个 sh 脚本路径')
  process.exit(2)
}

function resolveShell() {
  if (process.platform !== 'win32') return 'sh'

  const programFiles = process.env['ProgramFiles'] ?? 'C:\\Program Files'
  const candidates = [
    path.join(programFiles, 'Git', 'usr', 'bin', 'sh.exe'),
    'C:\\Program Files\\Git\\usr\\bin\\sh.exe',
    'C:\\Program Files (x86)\\Git\\usr\\bin\\sh.exe',
  ]

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate
  }

  return 'sh'
}

const shell = resolveShell()
const environment = { ...process.env }

if (process.platform === 'win32' && shell !== 'sh') {
  const gitBin = path.dirname(shell)
  const gitCmd = path.join(process.env['ProgramFiles'] ?? 'C:\\Program Files', 'Git', 'cmd')
  environment['PATH'] = [
    path.dirname(process.execPath),
    gitCmd,
    gitBin,
    environment['PATH'] ?? '',
  ].join(';')
}

const result = spawnSync(shell, [script, ...process.argv.slice(3)], {
  stdio: 'inherit',
  env: environment,
})

process.exit(result.status ?? 1)
