import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Client } from '../../../sdk/src/index.ts'
import { createTurn } from '../loop.ts'

function fixture(t: TestContext, verdicts: string[]) {
  const prev = process.env['XATION_HOME']
  const home = mkdtempSync(join(tmpdir(), 'goal-turn-'))
  process.env['XATION_HOME'] = home
  t.after(() => {
    if (prev === undefined) delete process.env['XATION_HOME']
    else process.env['XATION_HOME'] = prev
    rmSync(home, { recursive: true, force: true })
  })
  const calls: string[] = []
  const controller = new AbortController()
  const client: Client = {
    async call(method) {
      if (method === 'list') return []
      if (method === 'describe') return { model: 'offline', contextWindow: 128000 }
      return null
    },
    async *stream(_method, payload, options) {
      assert.ok(payload && typeof payload === 'object' && 'tools' in payload && Array.isArray(payload.tools))
      const judge = payload.tools.length === 0
      calls.push(judge ? 'judge' : 'work')
      const text = judge ? verdicts.shift() : 'updated files'
      if (text === 'cancel') controller.abort()
      if (text === 'throw') throw new Error('private provider error')
      if (judge) {
        assert.ok(options?.signal)
        yield { type: 'usage', inputTokens: 9, outputTokens: 3, contextWindow: 128000 }
      }
      yield { type: 'text', text: text ?? 'unexpected call' }
      yield { type: 'done', reason: text === 'truncated' ? 'length' : 'stop' }
    },
    close() {},
  }
  const loop = createTurn(client, client, client, client, client)
  async function run(text: string, signal = new AbortController().signal, language: 'en' | 'zh-CN' = 'en') {
    let out = ''
    for await (const event of loop.turn({ text, language }, { signal })) {
      if (event && typeof event === 'object' && 'text' in event) out += String(event.text)
    }
    return out
  }
  return { run, calls, loop, controller }
}

const met = '{"decision":"met","reason":"verified"}'
const more = '{"decision":"continue","reason":"more work"}'

test('goal: 超过 20 轮仍续跑，完成后不重复，查看清除不调用模型', async (t) => {
  const { run, calls, loop } = fixture(t, [...Array<string>(21).fill(more), met])
  const output = await run('/goal fix bug')
  assert.match(output, /Goal not met yet\.\.\. continuing/)
  assert.match(output, /Goal met: verified/)
  assert.match(await run('/goal'), /fix bug/)
  assert.match(await run('/goal resume'), /verified/)
  assert.equal(loop.history()[0]?.content, 'fix bug')
  assert.equal(calls.length, 44)
  assert.equal((await loop.info()).tokens, 22 * 12)
  await run('/goal clear')
  assert.match(await run('/goal'), /No goal/)
  await run('normal')
  assert.equal(calls.length, 45)
})

test('goal: 判断中断后只显式恢复，切换会话后不串目标', async (t) => {
  const { run, calls, loop, controller } = fixture(t, ['cancel', met])
  await run('/goal task', controller.signal)
  assert.match(await run('/goal'), /task/)
  assert.match(await run('/goal resume'), /verified/)
  assert.deepEqual(calls, ['work', 'judge', 'work', 'judge'])
  await loop.clear()
  assert.match(await run('/goal resume'), /No goal/)
})

test('goal: 续跑间隙可查看和清除，迟到的请求不重建目标', async (t) => {
  const { run, loop, calls } = fixture(t, [more, met])
  const stream = loop.turn({ text: '/goal task' }, { signal: new AbortController().signal })
  let cleared = false
  for await (const event of stream) {
    if (!event || typeof event !== 'object' || !('text' in event) || !String(event.text).includes('continuing')) continue
    assert.match(await run('/goal'), /running/)
    assert.match(await run('/goal replacement'), /running/)
    assert.match(await run('/goal clear'), /cleared/)
    cleared = true
  }
  assert.ok(cleared)
  assert.match(await run('/goal'), /No goal/)
  assert.deepEqual(calls, ['work', 'judge'])
})

test('goal: 异常、畸形、截断、需决策时暂停，不泄露错误或自动重试', async (t) => {
  const { run, calls } = fixture(t, ['throw', '???', 'truncated', '{"decision":"blocked","reason":"choose"}'])
  for (const command of ['/goal task', '/goal resume', '/goal resume', '/goal resume']) {
    const output = await run(command, undefined, 'zh-CN')
    assert.match(output, /暂停/)
    assert.doesNotMatch(output, /private provider/)
  }
  assert.match(await run('/goal'), /choose/)
  assert.equal(calls.length, 8)
})
