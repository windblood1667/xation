import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import ts from 'typescript'

import { terminalCopy } from '../copy.ts'

test('终端英文词表不包含中文', () => {
  const file = new URL('../copy.ts', import.meta.url)
  const source = ts.createSourceFile(
    file.pathname,
    fs.readFileSync(file, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  )
  let english: ts.ObjectLiteralExpression | null = null

  function findEnglish(node: ts.Node): void {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === 'EN' &&
      node.initializer !== undefined &&
      ts.isObjectLiteralExpression(node.initializer)
    ) {
      english = node.initializer
    }
    ts.forEachChild(node, findEnglish)
  }

  findEnglish(source)
  assert.ok(english)

  const found: string[] = []
  function inspect(node: ts.Node): void {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      if (/\p{Script=Han}/u.test(node.text)) found.push(node.text)
    } else if (ts.isTemplateExpression(node) && /\p{Script=Han}/u.test(node.getText(source))) {
      found.push(node.getText(source))
    }
    ts.forEachChild(node, inspect)
  }
  inspect(english)
  assert.deepEqual(found, [])
})

test('终端词表按语言返回恢复会话和启动会话文案', () => {
  const english = terminalCopy('en')
  assert.equal(english.sessions.resumed('s-1'), 'Resumed session s-1')
  assert.equal(english.command.resumed('s-1', 3), 'Resumed session s-1 (3 records)')
  assert.equal(english.command.startedSession('s-2', 'tree'), 'Started new session s-2 (tree)')
  assert.equal(english.rewind.actions.summary, 'Conversation + files, summarize discarded part')

  const chinese = terminalCopy('zh-CN')
  assert.equal(chinese.sessions.resumed('s-1'), '已恢复会话 s-1')
  assert.equal(chinese.command.startedSession('s-2', '树形'), '已开始新会话 s-2（树形）')
})
