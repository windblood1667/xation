import assert from 'node:assert/strict'
import test from 'node:test'

import { applyEvent, createRenderer, initialState, stripAnsi } from '../src/index.ts'

function makeTerminal(columns = 80, rows = 12) {
  let last = ''
  return {
    columns,
    rows,
    write(chunk: string) {
      last = chunk
    },
    text() {
      return stripAnsi(last)
    },
  }
}

test('statusLine respects custom item order, separator, and showMode', () => {
  const out = makeTerminal(80, 12)
  const renderer = createRenderer(out, {
    color: false,
    layout: {
      language: 'en',
      statusLine: {
        items: ['model', 'context'],
        separator: ' | ',
        showMode: false,
      },
    },
  })

  let state = initialState()
  state = applyEvent(state, { type: 'status', status: { mode: 'manual', model: 'gpt-demo' } })
  state = applyEvent(state, {
    type: 'usage',
    inputTokens: 1000,
    outputTokens: 200,
    contextWindow: 10000,
    sessionTokens: 1200,
  })
  state = applyEvent(state, { type: 'cwd', text: '~/my-project' })
  renderer.render(state)

  const lines = out.text().split(/\r?\n/)
  const statusLine = lines.find((line) => line.includes('ctx ')) ?? ''
  assert.match(statusLine, /gpt-demo \| ctx 10%/)
  assert.ok(!statusLine.includes('~/my-project'))
  assert.ok(!statusLine.includes('manual'))
  renderer.close()
})
