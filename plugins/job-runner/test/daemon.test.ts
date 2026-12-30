import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { createJobs, parseRetention } from '../jobs.ts'

test('parseRetention handles numbers and unlimited values', () => {
  assert.equal(parseRetention('50'), 50)
  assert.equal(parseRetention(10), 10)
  assert.equal(parseRetention('unlimited'), 'unlimited')
  assert.equal(parseRetention('0'), 'unlimited')
  assert.equal(parseRetention(0), 'unlimited')
  assert.equal(parseRetention('off'), 'unlimited')
})

test('jobs persist metadata/logs across restart and respect retention vs unlimited', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-jobs-daemon-'))
  try {
    const first = createJobs(dir, undefined, { stateDir: dir, retention: 1 })
    const job1 = first.start('echo hello-one', { detached: false })
    await first.wait(job1.id)
    assert.match(first.logs(job1.id).stdout, /hello-one/)

    const job2 = first.start('echo hello-two', { detached: false })
    await first.wait(job2.id)
    const afterPrune = first.list()
    assert.equal(afterPrune.length, 1)
    assert.equal(afterPrune[0]?.id, job2.id)

    const unlimited = createJobs(dir, undefined, { stateDir: dir, retention: 'unlimited' })
    const job3 = unlimited.start('echo hello-three', { detached: false })
    await unlimited.wait(job3.id)
    assert.equal(unlimited.list().length, 2)

    const reloaded = createJobs(dir, undefined, { stateDir: dir, retention: 'unlimited' })
    assert.equal(reloaded.list().length, 2)
    assert.match(reloaded.logs(job3.id).stdout, /hello-three/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('reloaded running jobs check PID liveness and stopAll stops alive jobs', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-jobs-pid-'))
  const indexFile = path.join(dir, 'jobs.json')
  try {
    fs.writeFileSync(
      indexFile,
      JSON.stringify({
        version: 1,
        next: 3,
        jobs: [
          {
            id: 'j-1',
            command: 'sleep 999',
            status: 'running',
            startedAt: 1000,
            exitCode: null,
            pid: 4242,
            workspace: dir,
            detached: true,
            stdoutFile: path.join(dir, 'j-1.out.log'),
            stderrFile: path.join(dir, 'j-1.err.log'),
          },
          {
            id: 'j-2',
            command: 'sleep 999',
            status: 'running',
            startedAt: 1001,
            exitCode: null,
            pid: 9999,
            workspace: dir,
            detached: true,
            stdoutFile: path.join(dir, 'j-2.out.log'),
            stderrFile: path.join(dir, 'j-2.err.log'),
          },
        ],
      }),
      'utf8',
    )

    const killed: number[] = []
    const jobs = createJobs(dir, undefined, {
      stateDir: dir,
      isPidAlive: (pid) => pid === 4242,
      killPid: (pid) => killed.push(pid),
    })

    const list = jobs.list()
    assert.equal(list.find((j) => j.id === 'j-1')?.status, 'running')
    assert.equal(list.find((j) => j.id === 'j-2')?.status, 'stopped')

    const res = jobs.stopAll()
    assert.equal(res.stopped, 1)
    assert.deepEqual(killed, [4242])
    assert.equal(jobs.list().find((j) => j.id === 'j-1')?.status, 'stopped')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
