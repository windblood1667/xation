import { test } from 'node:test'
import assert from 'node:assert/strict'

import { applyKey, createEditor } from '../src/editor.ts'
import { parseKeys } from '../src/keys.ts'

function type(editor: ReturnType<typeof createEditor>, text: string): ReturnType<typeof createEditor> {
  let current = editor
  for (const key of parseKeys(text)) {
    current = applyKey(current, key).editor
  }
  return current
}

test('普通字符追加，退格删除', () => {
  const editor = type(createEditor(), '你好a')
  assert.equal(editor.text, '你好a')

  const afterBackspace = applyKey(editor, { type: 'backspace' }).editor
  assert.equal(afterBackspace.text, '你好')
})

test('回车提交并记住历史', () => {
  const editor = type(createEditor(), '第一句')
  const result = applyKey(editor, { type: 'enter' })

  assert.equal(result.submit, '第一句')
  assert.equal(result.editor.text, '')
  assert.deepEqual(result.editor.history, ['第一句'])
})

test('上箭头调出上一条，下箭头回到空', () => {
  const editor = type(createEditor(['旧的']), '')
  const up = applyKey(editor, { type: 'up' }).editor
  assert.equal(up.text, '旧的')

  const down = applyKey(up, { type: 'down' }).editor
  assert.equal(down.text, '')
})

test('方向键与控制键被识别', () => {
  const keys = parseKeys(Buffer.from('\x1b[A\x1b[B\x1b[C\x1b[D\x1b[3~\x03\x04'))
  assert.deepEqual(
    keys.map((key) => key.type),
    ['up', 'down', 'right', 'left', 'delete', 'ctrl-c', 'ctrl-d'],
  )
})

test('中文字符按整字解析', () => {
  const keys = parseKeys('你好')
  assert.deepEqual(keys, [
    { type: 'text', text: '你' },
    { type: 'text', text: '好' },
  ])
})

test('cursor-aware editing inserts and deletes at the cursor', () => {
  let editor = createEditor()
  editor = applyKey(editor, { type: 'text', text: 'a' }).editor
  editor = applyKey(editor, { type: 'text', text: 'c' }).editor
  editor = applyKey(editor, { type: 'left' }).editor
  editor = applyKey(editor, { type: 'text', text: 'b' }).editor

  assert.equal(editor.text, 'abc')
  assert.equal(editor.cursor, 2)

  editor = applyKey(editor, { type: 'backspace' }).editor
  assert.equal(editor.text, 'ac')

  editor = applyKey(editor, { type: 'home' }).editor
  assert.equal(editor.cursor, 0)

  editor = applyKey(editor, { type: 'delete' }).editor
  assert.equal(editor.text, 'c')
})

test('上箭头翻历史后下箭头恢复未提交草稿', () => {
  let editor = type(createEditor(['旧的']), '正在编辑的草稿')
  editor = applyKey(editor, { type: 'left' }).editor
  editor = applyKey(editor, { type: 'left' }).editor
  const cursor = editor.cursor

  const up = applyKey(editor, { type: 'up' }).editor
  assert.equal(up.text, '旧的')
  assert.equal(up.historyIndex, 0)

  const down = applyKey(up, { type: 'down' }).editor
  assert.equal(down.text, '正在编辑的草稿')
  assert.equal(down.cursor, cursor)
  assert.equal(down.historyIndex, -1)
  assert.equal(down.draft, null)
})

test('多条历史间上下移动后仍能回到草稿', () => {
  let editor = type(createEditor(['旧一', '旧二']), '草稿内容')
  editor = applyKey(editor, { type: 'up' }).editor
  assert.equal(editor.text, '旧二')
  editor = applyKey(editor, { type: 'up' }).editor
  assert.equal(editor.text, '旧一')
  editor = applyKey(editor, { type: 'down' }).editor
  assert.equal(editor.text, '旧二')
  editor = applyKey(editor, { type: 'down' }).editor
  assert.equal(editor.text, '草稿内容')
})
