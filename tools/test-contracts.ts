import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const directory = path.resolve('contracts')
const present =
  fs.existsSync(directory) &&
  fs.readdirSync(directory).some((entry) => fs.statSync(path.join(directory, entry)).isDirectory())

if (!present) {
  console.log('✓ 没有契约包：当前所有能力都是第一层自带 API，等第二个真实实现出现再抽')
  process.exit(0)
}

const result = spawnSync('sh', ['-c', 'node --test contracts/*/test/*.test.ts'], { stdio: 'inherit' })
process.exit(result.status ?? 1)
