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
  // 包含全屏括号粘贴序列及默认 Margin 主题上边框内嵌语音按钮后的基线哈希。
  assert.deepEqual(hashes, [
    '724ee9d5357fd4035a133d27c5f57a9457c68f48864cf9a6538cb5e3327e22b1',
    'c0b42b75f6cb2c6c251fde1d66cf6b80f9d604fc6bb1f24ee50308c4316012a3',
    'cddff709f8e1b001feda2402fe48023626580a7e64f4b8718c027d0bc3fe0b06',
    'aff98a33544ab7a0d1b15a66cfafe374cda4d038a0c7eff227efa6a5027cda1d',
  ])
})
