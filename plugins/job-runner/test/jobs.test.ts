import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createJobs } from '../jobs.ts'

test('jobs: 启动、读取输出、结束状态', async () => {
  const jobs = createJobs(process.cwd())
  const started = jobs.start(`"${process.execPath}" -e "console.log('hi')"`)
  const finished = await jobs.wait(started.id)
  const logs = jobs.logs(started.id)
  assert.match(logs.stdout, /hi/)
  assert.equal(finished.status, 'done')
})

test('jobs: 可以停止运行中的任务', async () => {
  const jobs = createJobs(process.cwd())
  const started = jobs.start(`"${process.execPath}" -e "setTimeout(()=>{},5000)"`)
  assert.equal(jobs.stop(started.id), true)
  assert.equal(jobs.list()[0]?.status, 'stopped')
  const finished = await jobs.wait(started.id)
  assert.equal(finished.status, 'stopped')
})
