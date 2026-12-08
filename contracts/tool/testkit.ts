import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { Tools } from './types.ts'

export function runToolConformance(name: string, create: () => Tools): void {
  test(`${name}：至少提供一个工具，名字唯一且形状完整`, () => {
    const tools = create()
    const list = tools.list()

    assert.ok(list.length > 0)
    const names = list.map((tool) => tool.name)
    assert.equal(new Set(names).size, names.length)

    for (const tool of list) {
      assert.ok(tool.description.length > 0)
      assert.equal(typeof tool.parameters, 'object')
    }
  })

  test(`${name}：未知工具报错并点名，给出下一步`, async () => {
    const tools = create()

    await assert.rejects(
      async () => tools.call({ name: 'definitely-not-a-tool', args: {} }),
      (error: unknown) =>
        error instanceof Error &&
        error.message.includes('definitely-not-a-tool') &&
        error.message.includes('下一步'),
    )
  })
}
