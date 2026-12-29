import { test } from 'node:test'
import assert from 'node:assert/strict'

import { applyEvent, initialState } from '../src/store.ts'
import { createRenderer } from '../src/render.ts'
import { stripAnsi } from '../src/wrap.ts'

test('tui store: tool.delta 原地累积并限制缓冲上限，完成 tool 事件原地收尾', () => {
  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'block.delta', kind: 'tool', maxLength: 40_000, id: 'tl-1', title: 'run', text: 'first\n' })
  state = applyEvent(state, { type: 'block.delta', kind: 'tool', maxLength: 40_000, id: 'tl-1', title: 'run', text: 'second' })
  assert.equal(state.messages.length, 1)
  assert.equal(state.messages[0]?.done, false)
  assert.equal(state.messages[0]?.text, 'first\nsecond')

  const big = 'x'.repeat(50_000)
  state = applyEvent(state, { type: 'block.delta', kind: 'tool', maxLength: 40_000, id: 'tl-1', title: 'run', text: big })
  assert.equal(state.messages[0]?.text.length, 40_000)

  state = applyEvent(state, { type: 'block.append', kind: 'tool', id: 'tl-1', title: 'run', text: 'done output' })
  assert.equal(state.messages.length, 1)
  assert.equal(state.messages[0]?.done, true)
  assert.equal(state.messages[0]?.text, 'done output')
})

test('tui render: 未完成的流式工具卡直接显示运行状态与实时尾部输出', () => {
  let buffer = ''
  const terminal = {
    write(text: string) {
      buffer += text
    },
    columns: 80,
    rows: 24,
  }
  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'block.append', kind: 'user', text: 'run' })
  state = applyEvent(state, { type: 'block.delta', kind: 'tool', maxLength: 40_000, id: 'tl-2', title: 'run', text: 'step-1\nstep-2' })

  const renderer = createRenderer(terminal, { color: false, layout: { language: 'en' } })
  renderer.render(state)
  const output = stripAnsi(buffer)
  assert.match(output, /step-2/)
  assert.match(output, /running|运行/i)
})

test('tui store: 中断或 busy=false 时未完成的流式工具卡会被收尾为 done', () => {
  let interrupted = initialState('fullscreen')
  interrupted = applyEvent(interrupted, { type: 'block.delta', kind: 'tool', maxLength: 40_000, id: 'tl-i', title: 'run', text: 'partial' })
  assert.equal(interrupted.messages[0]?.done, false)
  interrupted = applyEvent(interrupted, { type: 'block.append', kind: 'interrupted', sealLive: true, text: 'Interrupted' })
  assert.equal(interrupted.messages[0]?.done, true)
  assert.equal(interrupted.messages[1]?.kind, 'interrupted')

  let stopped = initialState('fullscreen')
  stopped = applyEvent(stopped, { type: 'busy', busy: true })
  stopped = applyEvent(stopped, { type: 'block.delta', kind: 'tool', maxLength: 40_000, id: 'tl-b', title: 'run', text: 'partial' })
  assert.equal(stopped.messages[0]?.done, false)
  stopped = applyEvent(stopped, { type: 'busy', busy: false })
  assert.equal(stopped.busy, false)
  assert.equal(stopped.messages[0]?.done, true)
})
