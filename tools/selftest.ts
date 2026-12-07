import { spawnSync } from 'node:child_process'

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
    command: 'node --test tui/test/*.test.ts plugins/*/test/*.test.ts plugins-official/*/test/*.test.ts',
  },
  { name: 'test:fault', command: 'sh tools/go.sh -C kernel test -count=1 -run TestFault -v ./...' },
  {
    name: 'test:security',
    command:
      'node --test plugins/tool-fs/test/security.test.ts plugins-official/model-openai/test/security.test.ts',
  },
  { name: 'test:swap', command: 'sh tools/smoke-swap.sh' },
  { name: 'test:session', command: 'sh tools/smoke-session.sh' },
  { name: 'test:onboarding', command: 'sh tools/smoke-onboarding.sh' },
  { name: 'test:events', command: 'sh tools/smoke-events.sh' },
  { name: 'test:tool', command: 'sh tools/smoke-tool.sh' },
  { name: 'test:channel', command: 'sh tools/smoke-channel.sh' },
  { name: 'test:integration', command: 'sh tools/smoke-integration.sh' },
  { name: 'smoke:plugins', command: 'sh tools/smoke-plugins.sh' },
  { name: 'smoke:dist', command: 'sh tools/smoke-dist.sh' },
  { name: 'check:dist', command: 'sh tools/check-dist.sh' },
  { name: 'check:docs', command: 'sh tools/check-docs.sh' },
  { name: 'meta:guards', command: 'sh tools/meta-guards.sh' },
]

let failed = false

for (const stage of stages) {
  const result = spawnSync('sh', ['-c', stage.command], { stdio: 'inherit' })

  if (result.status === 0) {
    console.log(`✓ ${stage.name}`)
    continue
  }

  failed = true
  console.error(`✗ ${stage.name}：命令失败（退出码 ${result.status ?? 'signal'}）`)
  console.error(`  修复建议：先单独运行 \`${stage.command}\` 看第一条失败信息。`)
}

console.log(`已实现 ${stages.length} 阶段（本 MVP）`)
console.log('22 个阶段已全部接线（15 条发布门禁 + check:policy + check:dist + session/onboarding/events/tool/channel 端到端）')

if (failed) {
  process.exitCode = 1
}
