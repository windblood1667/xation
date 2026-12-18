import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { loadGoal, saveGoal } from '../goal.ts'
import { parseVerdict } from '../goal-judge.ts'

test('目标按会话和工作区隔离，不拼接外部路径，损坏时仍可清除', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'goal-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const goal = { text: 'do x', rounds: 2, done: false, reason: 'progress' }
  const scope = [home, '../escape', '../../x'] as const
  saveGoal(...scope, goal)
  assert.deepEqual(loadGoal(...scope), goal)
  assert.equal(loadGoal(home, 's2', '../../x'), null)
  assert.equal(loadGoal(home, '../escape', 'ws2'), null)
  const files = readdirSync(join(home, 'goals'))
  assert.equal(files.length, 1)
  const file = files[0]
  assert.ok(file && /^[a-f0-9]{64}\.json$/.test(file))
  for (const invalid of ['{not json', '{"text":"x"}']) {
    writeFileSync(join(home, 'goals', file), invalid)
    assert.throws(() => loadGoal(...scope), TypeError)
  }
  saveGoal(...scope, null)
  saveGoal(...scope, null)
  assert.equal(loadGoal(...scope), null)
})

test('判断仅接受明确结论与简短理由，畸形或夹带额外指令时暂停', () => {
  for (const decision of ['met', 'continue', 'blocked']) {
    const verdict = { decision, reason: 'evidence' }
    assert.deepEqual(parseVerdict(JSON.stringify(verdict)), verdict)
  }
  for (const bad of ['', 'null', '[]', 'yes', '{"decision":"met"}',
    '{"decision":"met","reason":"ok","task":"go"}', '{"decision":"ok","reason":"a"}',
    '{"decision":"continue","reason":"a\\nb"}', '{"decision":"continue","reason":"  "}',
    '{"decision":"met","reason":1}', JSON.stringify({ decision: 'met', reason: 'x'.repeat(201) })]) {
    assert.equal(parseVerdict(bad), null)
  }
})
