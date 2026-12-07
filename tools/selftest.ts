import { spawnSync } from 'node:child_process'

interface Stage {
  readonly name: string
  readonly command: string
  readonly implemented: boolean
  readonly pendingTask?: number
}

const stages: readonly Stage[] = [
  { name: 'typecheck', command: 'tsc -p tsconfig.json --noEmit', implemented: true },
  { name: 'lint:kernel', command: 'node tools/lint-kernel.ts', implemented: true },
  { name: 'test:unit', command: 'node --test packages/*/test/*.test.ts plugins/*/test/*.test.ts plugins-official/*/test/*.test.ts', implemented: true },
  { name: 'test:kernel', command: 'pnpm test:kernel', implemented: true },
  {
    name: 'test:integration',
    command:
      'node --test tests/integration/first-sentence.test.ts tests/integration/interrupt.test.ts tests/integration/timeout.test.ts',
    implemented: true,
  },
  { name: 'smoke:cli', command: 'node --test tests/integration/smoke.test.ts', implemented: true },
  { name: 'smoke:plugins', command: 'sh tools/smoke-plugins.sh', implemented: true },
]

let failed = false
let implementedCount = 0

for (const stage of stages) {
  if (!stage.implemented) {
    console.log(`- ${stage.name}：未实现（任务 ${stage.pendingTask}）`)
    continue
  }

  implementedCount += 1
  const result = spawnSync('pnpm', ['exec', ...stage.command.split(' ')], {
    stdio: 'inherit',
    shell: false,
  })

  if (result.status === 0) {
    console.log(`✓ ${stage.name}`)
    continue
  }

  failed = true
  console.error(`✗ ${stage.name}：命令失败（退出码 ${result.status ?? 'signal'}）`)
  console.error(`  修复建议：先单独运行 \`${stage.command}\` 看第一条失败信息。`)
}

console.log(`已实现 ${implementedCount} / ${stages.length} 阶段（本 MVP）`)
console.log('距 v0.1 发布门禁还差 10 个阶段：lint:generic、lint:errors、lint:code、test:contracts、test:swap、test:fault、test:security、check:dist、check:docs、meta:guards')

if (failed) {
  process.exitCode = 1
}
