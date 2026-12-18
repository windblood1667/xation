import { test } from 'node:test'
import assert from 'node:assert/strict'

import { applyEvent, initialState } from '../src/store.ts'

test('usage 换算上下文百分比并累计会话 token', () => {
  const state = applyEvent(initialState('fullscreen'), {
    type: 'usage',
    inputTokens: 420,
    outputTokens: 30,
    contextWindow: 1000,
    sessionTokens: 450,
  })

  assert.equal(state.contextPct, 42)
  assert.equal(state.sessionTokens, 450)
  assert.equal(state.status.tokens, 30)
})

test('compaction 是临时 UI 状态，不进入消息历史', () => {
  const before = initialState('fullscreen')
  const running = applyEvent(before, { type: 'compaction', compaction: { phase: 'running' } })
  assert.equal(running.compaction?.phase, 'running')
  assert.deepEqual(running.messages, [])
  const cleared = applyEvent(running, { type: 'compaction', compaction: null })
  assert.equal(cleared.compaction, null)
  assert.deepEqual(cleared.messages, [])
})

test('worked 作为助手消息后的独立时间线分支保存', () => {
  const state = applyEvent(initialState('fullscreen'), {
    type: 'worked',
    text: 'Worked for 3m 4s, took 3465 tok.',
  })

  assert.equal(state.messages[0]?.role, 'worked')
  assert.equal(state.messages[0]?.text, 'Worked for 3m 4s, took 3465 tok.')
  assert.equal(state.messages[0]?.done, true)
})

test('interrupted 作为助手树的独立结束节点保存', () => {
  const state = applyEvent(initialState('fullscreen'), {
    type: 'interrupted',
    text: 'Interrupted after 0s, took 0 tok.',
  })

  assert.equal(state.messages[0]?.role, 'interrupted')
  assert.equal(state.messages[0]?.text, 'Interrupted after 0s, took 0 tok.')
  assert.equal(state.messages[0]?.done, true)
})

test('窗口未知时不伪造上下文百分比', () => {
  const state = applyEvent(initialState('fullscreen'), {
    type: 'usage',
    inputTokens: 20,
    outputTokens: 2,
    contextWindow: 0,
    sessionTokens: 22,
  })

  assert.equal(state.contextPct, null)
})

test('输入为 0 时不显示 0% 上下文', () => {
  const state = applyEvent(initialState('fullscreen'), {
    type: 'usage',
    inputTokens: 0,
    outputTokens: 2,
    contextWindow: 1000,
    sessionTokens: 2,
  })

  assert.equal(state.contextPct, null)
})

test('上下文危险线取压缩线与 85% 上限中更早的一条', () => {
  const fallback = initialState('fullscreen')
  assert.equal(fallback.contextDangerAt, 85)

  const compact = applyEvent(fallback, { type: 'context.threshold', compactionPct: 72 })
  assert.equal(compact.contextDangerAt, 72)

  const limit = applyEvent(fallback, { type: 'context.threshold', compactionPct: 96 })
  assert.equal(limit.contextDangerAt, 85)

  const off = applyEvent(compact, { type: 'context.threshold', compactionPct: null })
  assert.equal(off.contextDangerAt, 85)
})

test('transcript 开关会重置滚动位置', () => {
  let state = applyEvent(initialState('inline'), { type: 'transcript.scroll', scroll: 8 })
  state = applyEvent(state, { type: 'transcript', open: true })
  assert.equal(state.transcript, true)
  assert.equal(state.transcriptScroll, 0)
})

test('思考流生成独立的 thinking 消息', () => {
  let state = applyEvent(initialState('fullscreen'), {
    type: 'thinking.delta',
    id: 't-1',
    text: '推理',
  })
  state = applyEvent(state, { type: 'thinking.end', id: 't-1' })
  assert.equal(state.messages[0]?.role, 'thinking')
  assert.equal(state.messages[0]?.text, '推理')
  assert.equal(state.messages[0]?.done, true)
})

test('单卡片展开状态与焦点独立保存', () => {
  let state = applyEvent(initialState('fullscreen'), {
    type: 'tool',
    title: 'read',
    text: '内容',
  })
  const id = state.messages[0]?.id ?? ''
  state = applyEvent(state, { type: 'card.toggle', id })
  state = applyEvent(state, { type: 'focus.card', index: 0 })
  assert.deepEqual(state.expandedCards, [id])
  assert.equal(state.focusCard, 0)
  state = applyEvent(state, { type: 'card.toggle', id })
  assert.deepEqual(state.expandedCards, [])
})

test('工具消息保留标题，展开状态可切换', () => {  let state = applyEvent(initialState('fullscreen'), {
    type: 'tool',
    title: 'read',
    text: '第一行\n第二行',
  })
  assert.equal(state.messages[0]?.title, 'read')
  state = applyEvent(state, { type: 'expand.tools', expanded: true })
  assert.equal(state.expandTools, true)
})

test('结束不存在的内容不会生成空消息', () => {
  let state = applyEvent(initialState('fullscreen'), { type: 'assistant.end', id: 'missing' })
  state = applyEvent(state, { type: 'thinking.end', id: 'missing-thinking' })
  assert.equal(state.messages.length, 0)
})

test('工具卡片之后的内容按时间顺序追加', () => {
  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'thinking.delta', id: 't1', text: '先想' })
  state = applyEvent(state, { type: 'assistant.delta', id: 'a1', text: '先看看目录' })
  state = applyEvent(state, { type: 'assistant.end', id: 'a1' })
  state = applyEvent(state, { type: 'thinking.end', id: 't1' })
  state = applyEvent(state, { type: 'tool', title: 'list', text: 'a.txt' })
  state = applyEvent(state, { type: 'thinking.delta', id: 't2', text: '再想' })
  state = applyEvent(state, { type: 'assistant.delta', id: 'a2', text: '最终回答' })

  assert.deepEqual(
    state.messages.map((message) => message.role),
    ['thinking', 'assistant', 'tool', 'thinking', 'assistant'],
  )
})

test('子代理进度卡片持续累积并在结束时更新状态', () => {
  let state = initialState('fullscreen')
  state = applyEvent(state, {
    type: 'agent.start',
    id: 'agent-1',
    title: 'reviewer',
    text: '检查代码',
  })
  state = applyEvent(state, {
    type: 'agent.delta',
    id: 'agent-1',
    text: '正在读取文件',
  })
  state = applyEvent(state, {
    type: 'agent.tool',
    id: 'agent-1',
    tool: 'read',
    text: 'a.ts',
  })
  state = applyEvent(state, { type: 'agent.end', id: 'agent-1', status: 'done' })

  assert.equal(state.messages[0]?.role, 'agent')
  assert.equal(state.messages[0]?.title, 'reviewer')
  assert.match(state.messages[0]?.text ?? '', /正在读取文件/)
  assert.match(state.messages[0]?.text ?? '', /▸ read/)
  assert.equal(state.messages[0]?.done, true)
  assert.equal(state.messages[0]?.agentStatus, 'done')
})

test('thinking: 空思考块不生成卡片', () => {
  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'thinking.delta', id: 't-empty', text: '' })
  assert.equal(state.messages.length, 0)

  state = applyEvent(state, { type: 'thinking.delta', id: 't-blank', text: ' \n\t ' })
  state = applyEvent(state, { type: 'thinking.end', id: 't-blank' })
  assert.equal(state.messages.length, 0)

  state = applyEvent(state, { type: 'thinking.delta', id: 't-empty', text: '想一下' })
  assert.equal(state.messages.length, 1)

  state = applyEvent(state, { type: 'thinking.delta', id: 't-empty', text: '' })
  assert.equal(state.messages[0]?.text, '想一下')

  state = applyEvent(state, { type: 'thinking.delta', id: 't-empty', text: '\n' })
  assert.equal(state.messages[0]?.text, '想一下\n')
})

test('assistant: 只含空白的回答分片不生成空卡片', () => {
  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'assistant.delta', id: 'a-blank', text: ' \n\t ' })
  state = applyEvent(state, { type: 'assistant.end', id: 'a-blank' })
  assert.equal(state.messages.length, 0)

  state = applyEvent(state, { type: 'assistant.delta', id: 'a-blank', text: '回答' })
  assert.equal(state.messages[0]?.text, '回答')
  state = applyEvent(state, { type: 'assistant.delta', id: 'a-blank', text: '\n' })
  assert.equal(state.messages[0]?.text, '回答\n')
})
