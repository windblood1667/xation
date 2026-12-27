import { test } from 'node:test'
import assert from 'node:assert/strict'

import { collectGitDiff } from '../git-diff.ts'
import type { GitRunner } from '../git-diff.ts'

function fakeGit(responses: Record<string, { status?: number; stdout?: string; stderr?: string; error?: Error }>): GitRunner {
  return (args) => {
    const key = args.join(' ')
    const response = responses[key] ?? { status: 0, stdout: '' }
    return {
      status: response.status ?? 0,
      stdout: response.stdout ?? '',
      stderr: response.stderr ?? '',
      ...(response.error === undefined ? {} : { error: response.error }),
    }
  }
}

test('diff: 收集状态、统计与完整 patch', () => {
  const run = fakeGit({
    'status --short': { stdout: ' M a.ts\n' },
    'diff --stat': { stdout: ' a.ts | 2 +-\n' },
    'diff --cached --stat': { stdout: '' },
    'diff --no-color': { stdout: 'diff --git a/a.ts b/a.ts\n-old\n+new\n' },
    'diff --cached --no-color': { stdout: '' },
  })
  const output = collectGitDiff('H:/ws', { run })
  assert.equal(output.hasChanges, true)
  assert.equal(output.status, 'M a.ts')
  assert.equal(output.stat, 'a.ts | 2 +-')
  assert.match(output.patch, /diff --git a\/a\.ts/)
  assert.match(output.patch, /-old\n\+new/)
})

test('diff: --stat 模式不请求 patch，无变化时为空', () => {
  const calls: string[] = []
  const base = fakeGit({})
  const run: GitRunner = (args, cwd) => {
    calls.push(args.join(' '))
    return base(args, cwd)
  }
  const output = collectGitDiff('H:/ws', { statOnly: true, run })
  assert.equal(output.hasChanges, false)
  assert.equal(output.patch, '')
  assert.ok(!calls.some((call) => call.includes('--no-color')))
})

test('diff: 非 git 目录给出可读错误', () => {
  const run = fakeGit({
    'status --short': { status: 128, stderr: 'fatal: not a git repository' },
  })
  assert.throws(() => collectGitDiff('H:/ws', { run }), /not a git repository/)
})
