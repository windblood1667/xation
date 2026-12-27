import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Client } from '../../../sdk/src/index.ts'
import { applyUiSnapshot, startUiContributions } from '../ui-contributions.ts'
import type { UiComponentView } from '../../../tui/src/index.ts'

test('ui-contributions applies snapshots and forwards actions to the owner', async () => {
  const components: UiComponentView[][] = []
  const variables: Record<string, string>[] = []
  const calls: Array<{ method: string; payload: unknown }> = []
  const sink = {
    setComponents(value: readonly UiComponentView[]) { components.push([...value]) },
    setVariables(value: Readonly<Record<string, string>>) { variables.push({ ...value }) },
  }
  const client: Client = {
    async call(method, payload) {
      calls.push({ method, payload })
      return { delivered: 1 }
    },
    stream() {
      return {
        async *[Symbol.asyncIterator]() {
          yield {
            revision: 1,
            components: [{ id: 'demo.panel', title: 'Demo', body: 'ready' }],
            variables: [{ id: 'demo.count', value: '2' }],
          }
        },
      }
    },
    close() {},
  }

  const bridge = startUiContributions(client, sink, () => {})
  await bridge.invoke({ componentId: 'demo.panel', actionId: 'refresh' })
  await new Promise<void>((resolve) => setImmediate(resolve))

  assert.equal(components.at(-1)?.[0]?.id, 'demo.panel')
  assert.equal(variables.at(-1)?.['demo.count'], '2')
  assert.deepEqual(calls, [{
    method: 'invoke',
    payload: { componentId: 'demo.panel', actionId: 'refresh' },
  }])
})

test('ui-contributions accepts a snapshot without touching business state', () => {
  const seen: string[][] = []
  applyUiSnapshot({
    setComponents(items) { seen.push(items.map((item) => item.id)) },
    setVariables() {},
  }, {
    revision: 4,
    components: [{ id: 'jobs', title: 'Jobs', body: 'one' }],
    variables: [],
  })
  assert.deepEqual(seen, [['jobs']])
})
