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
  assert.equal(english.sessions.entry('', 's', 1, ''), 's 1 turn')
  assert.equal(english.command.sessionEntry(1, '', 's', 2, 'hi'), '1. s  2 turns  hi')
  assert.equal(terminalCopy('zh-CN').sessions.entry('', 's', 2, ''), 's 2 轮')
  assert.equal(english.sessions.resumed('s-1'), 'Resumed session s-1')
  assert.equal(english.command.resumed('s-1', 3), 'Resumed session s-1 (3 records)')
  assert.equal(english.command.startedSession('s-2', 'tree'), 'Started new session s-2 (tree)')
  assert.equal(english.rewind.actions.summary, 'Conversation + files, summarize discarded part')

  const chinese = terminalCopy('zh-CN')
  assert.equal(chinese.sessions.resumed('s-1'), '已恢复会话 s-1')
  assert.equal(chinese.command.startedSession('s-2', '树形'), '已开始新会话 s-2（树形）')
})

test('终端词表包含提供商与模型动作菜单及删除提示', () => {
  const en = terminalCopy('en')
  assert.equal(en.picker.actionTitle('DeepSeek'), 'What to do with DeepSeek?')
  assert.equal(en.picker.actionEdit, 'Edit')
  assert.equal(en.picker.actionUse, 'Use')
  assert.equal(en.picker.actionDelete, 'Delete')
  assert.match(en.picker.deleteProviderSummary('DeepSeek', 'https://api.example/v1', 2, 'a, b'), /2 models: a, b/)
  assert.match(en.picker.deleteProviderActiveWarning, /deactivated/i)
  assert.match(en.picker.deleteProviderFailed('DeepSeek', 'read only'), /No changes were made/)
  assert.match(en.picker.deleteModelDeleted('DeepSeek / chat', true), /\/model/)

  const zh = terminalCopy('zh-CN')
  assert.equal(zh.picker.actionTitle('DeepSeek'), '要对 DeepSeek 做什么？')
  assert.equal(zh.picker.actionEdit, '编辑')
  assert.equal(zh.picker.actionUse, '使用')
  assert.equal(zh.picker.actionDelete, '删除')
  assert.match(zh.picker.deleteProviderSummary('DeepSeek', 'https://api.example/v1', 2, 'a, b'), /旗下 2 个模型：a, b/)
  assert.match(zh.picker.deleteModelFailed('DeepSeek / chat', 'read only'), /没有改动任何配置/)
})

test('终端崩溃提示包含错误与日志路径', () => {
  const en = terminalCopy('en')
  assert.match(en.common.crashNotice('boom', 'C:/log/kernel.log'), /boom/)
  assert.match(en.common.crashNotice('boom', 'C:/log/kernel.log'), /C:\/log\/kernel\.log/)
  const zh = terminalCopy('zh-CN')
  assert.match(zh.common.crashNotice('boom', 'C:/log/kernel.log'), /终端因错误停止/)
  assert.match(zh.common.crashNotice('boom', 'C:/log/kernel.log'), /C:\/log\/kernel\.log/)
})
