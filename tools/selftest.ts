import { spawnSync } from 'node:child_process'

interface Stage {
  readonly name: string
  readonly command: string
}

const stages: readonly Stage[] = [
  { name: 'typecheck', command: 'node_modules/.bin/tsc -p tsconfig.json --noEmit' },
  { name: 'test:kernel', command: 'sh tools/go.sh -C kernel test ./...' },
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
  { name: 'smoke:plugins', command: 'sh tools/smoke-plugins.sh' },
  { name: 'smoke:dist', command: 'sh tools/smoke-dist.sh' },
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
console.log('距 v0.1 发布门禁还差 7 个阶段：lint:generic、lint:errors、lint:code、test:contracts、test:integration、check:docs、meta:guards')

if (failed) {
  process.exitCode = 1
}
