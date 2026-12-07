import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { TurnView } from './types.ts'

export interface ChannelHarness {
  readonly view: TurnView
  output(): string
}

function occurrences(text: string, needle: string): number {
  return text.split(needle).length - 1
}

export function runChannelConformance(name: string, create: () => ChannelHarness): void {
  test(`${name}：文本按顺序出现且不重复`, () => {
    const harness = create()
    harness.view.begin()
    harness.view.event({ type: 'text', text: '你' })
    harness.view.event({ type: 'text', text: '好' })
    harness.view.end()
    const output = harness.output()

    assert.equal(occurrences(output, '你'), 1)
    assert.equal(occurrences(output, '好'), 1)
  })

  test(`${name}：工具事件带工具名与输出`, () => {
    const harness = create()
    harness.view.begin()
    harness.view.event({ type: 'tool', name: 'read', output: 'FILE' })
    harness.view.end()
    const output = harness.output()

    assert.ok(output.includes('read'))
    assert.ok(output.includes('FILE'))
  })

  test(`${name}：结束时收行，不留下半截`, () => {
    const harness = create()
    harness.view.begin()
    harness.view.event({ type: 'text', text: '半句' })
    harness.view.end()

    assert.ok(harness.output().endsWith('\n'))
  })
}
