import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { initialState, applyEvent } from '../src/store.ts'
import { createRenderer } from '../src/render.ts'
import { MARGIN_DARK_COLORS, MARGIN_LIGHT_COLORS } from '../src/theme.ts'

process.env['COLORTERM'] = 'truecolor'
test('Margin 迁移前的终端字节和鼠标命中保持一致', () => {
  const hashes = []
  for (const columns of [50, 108]) {
    for (const colors of [MARGIN_DARK_COLORS, MARGIN_LIGHT_COLORS]) {
      const hash = createHash('sha256')
      const terminal = { columns, rows: 26, write: (text: string) => { hash.update(text) } }
      const renderer = createRenderer(terminal, { colors, color: true, fullRepaint: false })
      let state = initialState('fullscreen')
      renderer.render(state)
      state = applyEvent(state, { type: 'block.append', kind: 'user', text: '审查布局' })
      state = applyEvent(state, { type: 'block.append', kind: 'tool', title: 'Read', text: 'first\nsecond' })
      state = applyEvent(state, { type: 'block.delta', kind: 'assistant', skipEmptyStart: true, id: 'a', text: '完成 **检查**' })
      state = applyEvent(state, { type: 'block.append', kind: 'worked', text: 'Worked for 5s' })
      renderer.render(state)
      for (let y = 1; y <= terminal.rows; y++) for (let x = 1; x <= columns; x++) {
        hash.update(JSON.stringify([renderer.hit(x,y), renderer.hitCard(x,y)]))
      }
      renderer.render({ ...state, input: '/s' })
      hashes.push(hash.digest('hex'))
    }
  }
  // 包含全屏模式开启/关闭括号粘贴序列（\x1b[?2004h / \x1b[?2004l）后的基线哈希。
  assert.deepEqual(hashes, [
    '19fa15975e9903c9b66beedb7d58a7fff35a4db0af5813903542d7d1315decfe',
    '599c8c8c6e2c3e910113e0f75ce0b4b17fb6e8eadb14c476a728302cc7bf910d',
    '5c17e439f54ab6e0d5cc5ced201f3333ffcb24b63f1d8db1dc12d056cc631726',
    '6713b53c545205f2c0205f02c8c17f20d215985c773f590eaa594429ea868ed6',
  ])
})
