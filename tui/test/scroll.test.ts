import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRenderer } from '../src/render.ts'
import { applyEvent, initialState } from '../src/store.ts'
import type { ViewMessage } from '../src/store.ts'

function screen() {
  const writes: string[] = []
  const terminal = { columns: 100, rows: 24, write(text: string) { writes.push(text) } }
  const renderer = createRenderer(terminal, { layout: { scrollbar: 'overflow' } })
  return { writes, terminal, renderer }
}

test('全屏滚动：正文和滚动条成对同步，一帧一次写入，窗口变化同样处理', () => {
  const { writes, renderer, terminal } = screen()
  try {
    let state = applyEvent(initialState('fullscreen'), { type: 'block.append', kind: 'user', text: Array.from({ length: 100 }, (_, i) => `Row ${i}`).join('\n') })
    renderer.render(state)
    for (const columns of [100, 70]) {
      writes.length = 0
      terminal.columns = columns
      state = applyEvent(state, { type: 'scroll', scroll: state.scroll + 3 })
      renderer.render(state)
      assert.equal(writes.length, 1)
      const frame = writes[0] ?? ''
      assert.ok(frame.startsWith('\x1b[?2026h') && frame.endsWith('\x1b[?2026l'))
      assert.match(frame, /Row /)
      assert.ok(frame.includes(`;${columns}H`))
    }
  } finally { renderer.close() }
})

test('滚动不重复读取历史正文；流式追加复用旧消息，换宽、主题、会话时正确失效', () => {
  const { writes, terminal, renderer } = screen()
  let reads = 0
  const messages: ViewMessage[] = Array.from({ length: 200 }, (_, index) => ({
    role: 'assistant', done: true, id: `msg${index}`,
    get text() { reads++; return `**text ${index}**` },
  }))
  try {
    let state = applyEvent(initialState('fullscreen'), { type: 'history', messages })
    renderer.render(state)
    assert.ok(reads > 0)
    reads = 0
    renderer.render(applyEvent(state, { type: 'scroll', scroll: 12 }))
    assert.equal(reads, 0)
    state = applyEvent(state, { type: 'block.delta', kind: 'assistant', skipEmptyStart: true, id: 'stream', text: 'new line' })
    renderer.render(state)
    assert.equal(reads, 0)
    assert.ok(writes.at(-1)?.includes('new line'))
    terminal.columns = 40
    renderer.render(state)
    assert.ok(reads > 0)
    reads = 0
    renderer.update({ layout: { spacing: 0 } })
    assert.ok(reads > 0)
    state = applyEvent(state, { type: 'transcript', open: true })
    renderer.render(state)
    reads = 0
    renderer.render(applyEvent(state, { type: 'transcript.scroll', scroll: 15 }))
    assert.equal(reads, 0)
    const next = applyEvent(state, { type: 'history', messages: [{ id: 'stream', text: 'different', role: 'assistant', done: true }] })
    renderer.render(next)
    assert.ok(writes.at(-1)?.includes('different'))
  } finally { renderer.close() }
})

test('经典视图走原生行流：不进备用屏幕、不接管鼠标，也不做全屏定址', () => {
  const { writes, renderer } = screen()
  renderer.render(applyEvent(initialState(), { type: 'block.append', kind: 'user', text: 'normal' }))
  const frame = writes.join('')
  renderer.close()
  assert.ok(!frame.includes('\x1b[?1049h'))
  assert.ok(!frame.includes('\x1b[?1003h'))
  assert.ok(!frame.includes('\x1b[?1006h'))
  assert.ok(!frame.includes('\x1b[2J'))
  assert.ok(frame.includes('normal'))
  assert.ok(frame.includes('\r\n'))
})
