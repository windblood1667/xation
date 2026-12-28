import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const home = fs.mkdtempSync(path.join(process.platform === 'win32' ? os.tmpdir() : '/tmp', 'xation-selftest-'))
const run = fs.mkdtempSync(path.join(process.platform === 'win32' ? os.tmpdir() : '/tmp', 'xation-run-'))
process.env['XATION_HOME'] = home
process.env['XDG_RUNTIME_DIR'] = run
process.on('exit', () => {
  fs.rmSync(home, { recursive: true, force: true })
  fs.rmSync(run, { recursive: true, force: true })
})

interface Stage {
  readonly name: string
  readonly command: string
}

const stages: readonly Stage[] = [
  { name: 'typecheck', command: 'node_modules/.bin/tsc -p tsconfig.json --noEmit' },
  { name: 'lint:code', command: 'node tools/lint-code.ts .' },
  { name: 'lint:generic', command: 'node tools/lint-generic.ts .' },
  { name: 'lint:errors', command: 'node tools/lint-errors.ts .' },
  { name: 'check:policy', command: 'node tools/check-policy.ts' },
  { name: 'test:kernel', command: 'sh tools/go.sh -C kernel test ./...' },
  { name: 'test:contracts', command: 'node tools/test-contracts.ts' },
  {
    name: 'test:plugins',
    command: 'node --test sdk/test/*.test.ts tui/test/*.test.ts plugins/*/test/*.test.ts',
  },
  { name: 'test:fault', command: 'sh tools/go.sh -C kernel test -count=1 -run TestFault -v ./...' },
  {
    name: 'test:security',
    command:
      'node --test plugins/tool-fs/test/security.test.ts plugins/model-openai/test/security.test.ts',
  },
  { name: 'test:swap', command: 'sh tools/smoke-swap.sh' },
  { name: 'test:session', command: 'sh tools/smoke-session.sh' },
  { name: 'test:session-storage', command: 'sh tools/smoke-session-storage.sh' },
  { name: 'test:onboarding', command: 'sh tools/smoke-onboarding.sh' },
  { name: 'test:events', command: 'sh tools/smoke-events.sh' },
  { name: 'test:ui', command: 'sh tools/smoke-ui.sh' },
  { name: 'test:tool', command: 'sh tools/smoke-tool.sh' },
  { name: 'test:tool-mcp', command: 'sh tools/smoke-tool-mcp.sh' },
  { name: 'test:channel', command: 'sh tools/smoke-channel.sh' },
  { name: 'test:integration', command: 'sh tools/smoke-integration.sh' },
  { name: 'test:lifecycle', command: 'sh tools/smoke-lifecycle.sh' },
  { name: 'smoke:plugins', command: 'sh tools/smoke-plugins.sh' },
  { name: 'smoke:dist', command: 'sh tools/smoke-dist.sh' },
  { name: 'check:dist', command: 'sh tools/check-dist.sh' },
  { name: 'check:docs', command: 'sh tools/check-docs.sh' },
  { name: 'meta:guards', command: 'sh tools/meta-guards.sh' },
]

const isWindows = process.platform === 'win32'

function resolveShell(): string {
  if (!isWindows) return 'sh'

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

if (isWindows && shell !== 'sh') {
  const gitBin = path.dirname(shell)
  const gitCmd = path.join(process.env['ProgramFiles'] ?? 'C:\\Program Files', 'Git', 'cmd')
  environment['PATH'] = [
    path.dirname(process.execPath),
    gitCmd,
    gitBin,
    environment['PATH'] ?? '',
  ].join(';')
}

let failed = false

for (const stage of stages) {
  const result = spawnSync(shell, ['-c', stage.command], { stdio: 'inherit', env: environment })

  if (result.status === 0) {
    console.log(`✓ ${stage.name}`)
    continue
  }

  failed = true
  console.error(`✗ ${stage.name}：命令失败（退出码 ${result.status ?? 'signal'}）`)
  console.error(`  修复建议：先单独运行 \`${stage.command}\` 看第一条失败信息。`)
}

console.log(`已实现 ${stages.length} 阶段（本 MVP）`)
console.log(
  `${stages.length} 个阶段已全部接线（15 条发布门禁 + check:policy + check:dist + session/storage/onboarding/events/ui/tool/tool-mcp/channel 端到端）`,
)

if (failed) {
  process.exitCode = 1
}
