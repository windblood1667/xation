import { test } from 'node:test'
import assert from 'node:assert/strict'

import { commandSuggestions, completeCommand, isKnownCommand, matchingCommands } from '../src/commands.ts'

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
