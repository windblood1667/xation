import { spawnSync } from 'node:child_process'

interface Stage {
  readonly name: string
  readonly command: string
  readonly implemented: boolean
  readonly pendingTask?: number
}

const stages: readonly Stage[] = [
  { name: 'typecheck', command: 'tsc -p tsconfig.json --noEmit', implemented: true },
  { name: 'lint:kernel', command: 'node tools/lint-kernel.ts', implemented: false, pendingTask: 6 },
  { name: 'test:unit', command: 'node --test "packages/kernel/test/*.test.ts"', implemented: false, pendingTask: 2 },
  { name: 'test:integration', command: 'node --test tests/integration/first-sentence.test.ts', implemented: false, pendingTask: 9 },
  { name: 'smoke:cli', command: 'node --test tests/integration/smoke.test.ts', implemented: false, pendingTask: 10 },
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

if (failed) {
  process.exitCode = 1
}
