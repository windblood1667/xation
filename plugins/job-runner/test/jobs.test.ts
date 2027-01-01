import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { createJobs } from '../jobs.ts'

function withStateDir(fn: (stateDir: string) => Promise<void>): Promise<void> {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-jobs-state-'))
  return fn(stateDir).finally(() => {
    fs.rmSync(stateDir, { recursive: true, force: true })
  })
}

test('jobs: 启动、读取输出、结束状态', () =>
  withStateDir(async (stateDir) => {
    const jobs = createJobs(process.cwd(), undefined, { stateDir })
    const started = jobs.start(`"${process.execPath}" -e "console.log('hi')"`)
    const finished = await jobs.wait(started.id)
    const logs = jobs.logs(started.id)
    assert.match(logs.stdout, /hi/)
    assert.equal(finished.status, 'done')
  }))

test('jobs: 可以停止运行中的任务', () =>
  withStateDir(async (stateDir) => {
    const jobs = createJobs(process.cwd(), undefined, { stateDir })
    const started = jobs.start(`"${process.execPath}" -e "setTimeout(()=>{},5000)"`)
    assert.equal(jobs.stop(started.id), true)
    assert.equal(jobs.list().find((item) => item.id === started.id)?.status, 'stopped')
    const finished = await jobs.wait(started.id)
    assert.equal(finished.status, 'stopped')
  }))

test('jobs: 切换工作区后新任务在新目录运行', () =>
  withStateDir(async (stateDir) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-jobs-'))
    const jobs = createJobs(process.cwd(), undefined, { stateDir })

    try {
      assert.equal(jobs.currentWorkspace(), path.resolve(process.cwd()))
      assert.deepEqual(jobs.setWorkspace(dir), { workspace: path.resolve(dir) })
      assert.equal(jobs.currentWorkspace(), path.resolve(dir))

      const started = jobs.start(`"${process.execPath}" -e "console.log(process.cwd())"`)
      const finished = await jobs.wait(started.id)
      assert.equal(finished.status, 'done')
      assert.ok(jobs.logs(started.id).stdout.includes(path.basename(dir)))
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }))

test('jobs: 启动、停止和自然结束都会通知界面刷新', () =>
  withStateDir(async (stateDir) => {
    let changes = 0
    const jobs = createJobs(process.cwd(), () => { changes += 1 }, { stateDir })
    const started = jobs.start(`"${process.execPath}" -e "process.exit(0)"`)
    await jobs.wait(started.id)
    assert.ok(changes >= 2)
    const long = jobs.start(`"${process.execPath}" -e "setTimeout(()=>{},5000)"`)
    assert.equal(jobs.stop(long.id), true)
    await jobs.wait(long.id)
    assert.ok(changes >= 4)
  }))
