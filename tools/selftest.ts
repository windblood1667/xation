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
console.log('距 v0.1 发布门禁还差 11 个阶段：契约一致性、换装、故障注入、安全、打包、文档、守卫自测等')

if (failed) {
  process.exitCode = 1
}
