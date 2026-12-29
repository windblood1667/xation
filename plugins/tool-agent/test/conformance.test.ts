import { test } from 'node:test'
import assert from 'node:assert/strict'

import type { Client } from '../../../sdk/src/index.ts'
import { runToolConformance } from '../contracts/tool/testkit.ts'
import { createAgentTools, createSubagents } from '../subagents.ts'
import type { ToolSources } from '../sources.ts'

function noopClient(): Client {
  return {
    async call() {
      return { model: 'test-model' }
    },
    stream() {
      return (async function* () {})()
    },
    close() {},
  }
}

function emptySources(): ToolSources {
  return {
    names: () => [],
    async list() {
      return []
    },
    async call() {
      return ''
    },
    async setWorkspace(path) {
      return { workspace: path, warnings: [] }
    },
    async describe() {
      return []
    },
  }
}

function agentTools() {
  const service = createSubagents({
    model: noopClient(),
    sources: emptySources(),
    policy: noopClient(),
    workspace: () => '',
    skills: () => [],
    hooks: () => ({ config: {}, warnings: [] }),
  })
  return createAgentTools(service)
}

runToolConformance('tool-agent', () => {
  const source = agentTools()
  return {
    list: () => source.list(),
    call: (call, opts) => source.call(call, opts),
    stream: (call, opts) => source.stream(call, opts),
  }
})

test('tool-agent：工具卡包含角色与 model 参数', () => {
  const [descriptor] = agentTools().list()
  assert.equal(descriptor?.name, 'agent')
  assert.ok(descriptor?.description.includes('general'))
  const parameters = descriptor?.parameters as {
    properties?: Record<string, unknown>
  }
  assert.ok(parameters.properties?.['model'] !== undefined)
  assert.ok(parameters.properties?.['tasks'] !== undefined)
})
