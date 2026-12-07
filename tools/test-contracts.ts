import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

function testFiles(root: string, area: string, suffix: string): string[] {
  const base = path.join(root, area)
  if (!fs.existsSync(base)) return []

  const files: string[] = []
  for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const testDir = path.join(base, entry.name, 'test')
    if (!fs.existsSync(testDir)) continue
    for (const candidate of fs.readdirSync(testDir)) {
      if (candidate.endsWith(suffix)) files.push(path.join(testDir, candidate))
    }
  }
  return files
}

const root = process.cwd()
const contractTests = testFiles(root, 'contracts', '.test.ts')
const conformanceTests = [
  ...testFiles(root, 'plugins', 'conformance.test.ts'),
  ...testFiles(root, 'plugins-official', 'conformance.test.ts'),
]

if (contractTests.length === 0 && conformanceTests.length === 0) {
  console.log('✓ 没有契约包：当前所有能力都是第一层自带 API，等第二个真实实现出现再抽')
  process.exit(0)
}

const result = spawnSync('node', ['--test', ...contractTests, ...conformanceTests], {
  stdio: 'inherit',
})
process.exit(result.status ?? 1)
