import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  commandSuggestions,
  commandsFor,
  completeCommand,
  isKnownCommand,
  matchingCommands,
} from '../src/commands.ts'

test('命令补全：唯一匹配直接补全', () => {
  assert.equal(completeCommand('/he'), '/help')
  assert.equal(completeCommand('/sess'), '/session')
  assert.equal(completeCommand('/hel'), '/help')
})

test('命令补全：多个匹配先补到公共前缀', () => {
  assert.equal(completeCommand('/ses'), '/session')
  assert.equal(completeCommand('/h'), '/help')
})

test('命令补全：完整命令或非命令不处理', () => {
  assert.equal(completeCommand('/help'), null)
  assert.equal(completeCommand('/mode'), null)
  assert.equal(completeCommand('hello'), null)
  assert.equal(completeCommand('/help me'), null)
  assert.equal(completeCommand('/nope'), null)
})

test('命令补全：候选列表与完整命令', () => {
  assert.deepEqual(
    matchingCommands('/he').map((command) => command.name),
    ['/help'],
  )
  assert.equal(commandSuggestions('/help').length, 0)
  assert.equal(commandSuggestions('/nope').length, 0)
  assert.deepEqual(
    commandSuggestions('/h').map((command) => command.name),
    ['/help', '/hooks', '/history'],
  )
  assert.equal(isKnownCommand('/mode'), true)
  assert.equal(isKnownCommand('/nope'), false)
})

test('命令说明按界面语言切换', () => {
  const english = commandsFor('en')
  assert.equal(english.length, 54)
  assert.ok(isKnownCommand('/models'))
  assert.equal(matchingCommands('/models')[0]?.description, matchingCommands('/model')[0]?.description)
  assert.equal(completeCommand('/go'), '/goal')
  assert.match(matchingCommands('/goal', 'zh-CN')[0]?.description ?? '', /目标/)
  assert.match(matchingCommands('/goal', 'en')[0]?.description ?? '', /goal/i)
  assert.equal(
    english.find((command) => command.name === '/resume')?.description,
    'Resume a session (latest or id)',
  )
  assert.match(
    english.find((command) => command.name === '/plan')?.description ?? '',
    /plan/i,
  )
  assert.ok(english.every((command) => !/\p{Script=Han}/u.test(command.description)))

  const chinese = matchingCommands('/resume', 'zh-CN')
  assert.equal(chinese[0]?.description, '恢复会话（latest 或 id）')
  assert.equal(
    commandSuggestions('/resu', Number.POSITIVE_INFINITY, 'en')[0]?.description,
    'Resume a session (latest or id)',
  )
})
