import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createJobs } from '../jobs.ts'

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

test('jobs: 启动、读取输出、结束状态', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-jobs-'))
  try {
    const jobs = createJobs(dir)
    const started = jobs.start(`"${process.execPath}" -e "console.log('hi')"`)
    await sleep(300)
    const logs = jobs.logs(started.id)
    assert.match(logs.stdout, /hi/)
    assert.equal(jobs.list()[0]?.status, 'done')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('jobs: 可以停止运行中的任务', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-jobs-'))
  try {
    const jobs = createJobs(dir)
    const started = jobs.start(`"${process.execPath}" -e "setTimeout(()=>{},5000)"`)
    assert.equal(jobs.stop(started.id), true)
    assert.equal(jobs.list()[0]?.status, 'stopped')
    await sleep(200)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
