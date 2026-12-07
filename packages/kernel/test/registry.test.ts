import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createKernel } from '../src/kernel.ts'
import { ContractError, PluginFailure } from '../src/errors.ts'
import type { KernelContext, Plugin } from '../src/types.ts'

function makePlugin(
  name: string,
  manifest: { provides?: Record<string, string>; requires?: Record<string, string> },
  activate: (ctx: KernelContext) => void | Promise<void>,
): Plugin {
  return { manifest: { name, version: '1.0.0', ...manifest }, activate }
}

test('插件不能提供清单里没声明的能力', async () => {
  const rogue = makePlugin('rogue', {}, (ctx) => {
    ctx.provide('chat-model', {})
  })

  await assert.rejects(
    () => createKernel().boot([rogue]),
    (error: unknown) => {
      assert.ok(error instanceof PluginFailure)
      assert.ok(error.cause instanceof ContractError)
      assert.match(error.message, /rogue[\s\S]*chat-model/)
      return true
    },
  )
})

test('同一插件重复提供同一能力被拒绝', async () => {
  const twice = makePlugin('twice', { provides: { 'chat-model': '1.0.0' } }, (ctx) => {
    ctx.provide('chat-model', { first: true })
    ctx.provide('chat-model', { second: true })
  })

  await assert.rejects(() => createKernel().boot([twice]), /chat-model/)
})

test('登记被撤销后不能再取', async () => {
  const provider = makePlugin('provider', { provides: { 'chat-model': '1.0.0' } }, (ctx) => {
    ctx.provide('chat-model', {}).dispose()
  })
  const consumer = makePlugin('consumer', { requires: { 'chat-model': '^1.0.0' } }, (ctx) => {
    ctx.consume('chat-model')
  })

  await assert.rejects(() => createKernel().boot([provider, consumer]), /chat-model/)
})

test('版本范围不满足时拒绝取用', async () => {
  const provider = makePlugin('provider', { provides: { 'chat-model': '1.0.0' } }, (ctx) => {
    ctx.provide('chat-model', {})
  })
  const consumer = makePlugin('consumer', { requires: { 'chat-model': '^2.0.0' } }, (ctx) => {
    ctx.consume('chat-model', '^2.0.0')
  })

  await assert.rejects(
    () => createKernel().boot([provider, consumer]),
    (error: unknown) => {
      assert.ok(error instanceof PluginFailure)
      assert.match(error.message, /\^2\.0\.0|2\.0\.0/)
      return true
    },
  )
})
