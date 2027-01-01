import fs from 'node:fs'
import path from 'node:path'

import { attachToHub, serve } from '../../sdk/src/index.ts'
import {
  deleteAgentDefinition,
  listManagedAgents,
  saveAgentDefinition,
} from './agent-registry.ts'
import type { AgentScope } from './agent-registry.ts'
import { executeAgentCommand } from './commands.ts'
import type { AgentCommandRequest } from './commands.ts'
import { createHubToolSources, createToolSources } from './sources.ts'
import type { ToolSources } from './sources.ts'
import { createAgentTools, createSubagents } from './subagents.ts'

let subagents: ReturnType<typeof createSubagents> | undefined
let sources: ToolSources | undefined

function current(): ReturnType<typeof createSubagents> {
  if (subagents === undefined) throw new Error('子代理还没装配完成')
  return subagents
}

const AGENT_MANAGE_DESCRIPTOR = {
  name: 'agent_manage',
  kind: 'edit' as const,
  description:
    'List, create, update, or delete named subagent identities (including description, model, allowed tools, maxSteps, and instructions). Use scope="user" for global roles or scope="project" for trusted workspace roles.',
  parameters: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['list', 'create', 'update', 'delete'] },
      name: { type: 'string', description: 'Subagent identifier (letters, digits, -, _)' },
      description: { type: 'string', description: 'When/why to use this subagent' },
      scope: { type: 'string', enum: ['user', 'project'] },
      model: { type: 'string', description: 'Optional model override for this subagent' },
      tools: {
        type: 'array',
        items: { type: 'string' },
        description: 'Optional tool allowlist',
      },
      maxSteps: { type: 'number', description: 'Optional max tool loop steps' },
      instructions: { type: 'string', description: 'Optional system prompt body' },
    },
    required: ['action'],
  },
}

function runAgentManage(args: Record<string, unknown>, cwd: string): string {
  const action = String(args['action'] ?? 'list')
  const scopeRaw = String(args['scope'] ?? 'user')
  const scope: AgentScope = scopeRaw === 'project' ? 'project' : 'user'
  if (action === 'list') {
    return JSON.stringify(listManagedAgents({ cwd }), null, 2)
  }
  const name = String(args['name'] ?? '')
  if (action === 'delete') {
    return JSON.stringify(deleteAgentDefinition(name, scope, { cwd }), null, 2)
  }
  if (action === 'create' || action === 'update') {
    const tools = Array.isArray(args['tools'])
      ? args['tools'].filter((item): item is string => typeof item === 'string')
      : undefined
    const maxSteps =
      typeof args['maxSteps'] === 'number' && Number.isFinite(args['maxSteps'])
        ? args['maxSteps']
        : undefined
    const result = saveAgentDefinition(
      {
        name,
        description: String(args['description'] ?? ''),
        scope,
        ...(typeof args['model'] === 'string' ? { model: args['model'] } : {}),
        ...(tools === undefined ? {} : { tools }),
        ...(maxSteps === undefined ? {} : { maxSteps }),
        ...(typeof args['instructions'] === 'string' ? { body: args['instructions'] } : {}),
      },
      { cwd, mode: action },
    )
    return JSON.stringify(result, null, 2)
  }
  throw new Error(`不支持的 agent_manage 操作：${action}`)
}

await serve({
  name: 'tool-agent',
  version: '0.0.1',
  requires: { 'model-router': '^0.1.0', 'policy-basic': '^0.0.1' },
  optionalRequires: {
    'tool-hub': '^0.1.0',
    events: '^0.0.1',
    'session-router': '^0.1.0',
    'command-hub': '^0.1.0',
  },
  methods: {
    list: () => [...createAgentTools(current()).list(), AGENT_MANAGE_DESCRIPTOR],
    call: async (payload, context) => {
      const input = (payload ?? {}) as { name?: unknown; args?: unknown }
      const name = String(input.name ?? '')
      const args =
        input.args !== null &&
        typeof input.args === 'object' &&
        !Array.isArray(input.args)
          ? (input.args as Record<string, unknown>)
          : {}
      if (name === 'agent_manage') {
        return runAgentManage(args, process.env['XATION_WORKSPACE'] ?? process.cwd())
      }
      if (name !== 'agent') {
        throw new Error(`没有这个工具：${name}`)
      }
      return current().run(args, context.signal)
    },
    stream: (payload, context) => {
      const input = (payload ?? {}) as { name?: unknown; args?: unknown; sessionId?: unknown }
      const name = String(input.name ?? '')
      const args =
        input.args !== null &&
        typeof input.args === 'object' &&
        !Array.isArray(input.args)
          ? (input.args as Record<string, unknown>)
          : {}
      if (name !== 'agent') {
        throw new Error(`没有这个工具：${name}`)
      }
      const sessionId =
        typeof input.sessionId === 'string' && input.sessionId.length > 0
          ? input.sessionId
          : undefined
      return current().stream(args, {
        signal: context.signal,
        ...(sessionId === undefined ? {} : { sessionId }),
      })
    },
    approve: (payload) => {
      const input = (payload ?? {}) as { id?: unknown; decision?: unknown }
      return current().approve({
        id: String(input.id ?? ''),
        decision: String(input.decision ?? 'deny'),
      })
    },
    setWorkspace: async (payload) => {
      const target = path.resolve(String((payload as { path?: unknown }).path ?? ''))
      if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
        throw new Error(`工作目录不存在：${target}`)
      }
      const pool = sources
      const result =
        pool === undefined
          ? { workspace: target, warnings: [] }
          : await pool.setWorkspace(target)
      process.chdir(target)
      process.env['XATION_WORKSPACE'] = target
      return { workspace: target, warnings: result.warnings }
    },
    currentWorkspace: () => ({ workspace: process.env['XATION_WORKSPACE'] ?? process.cwd() }),
    describe: () => ({
      capability: 'tool-agent',
      sourceKind: 'agent',
      version: '1.0.0',
      tools: ['agent', 'agent_manage'],
    }),
    agents: () => current().agents(),
    managedAgents: () => listManagedAgents({ cwd: process.env['XATION_WORKSPACE'] ?? process.cwd() }),
    cancelAgent: (payload) => {
      const input = (payload ?? {}) as { id?: unknown }
      return current().cancel(
        typeof input.id === 'string' ? { id: input.id } : {},
      )
    },
    executeCommand: (payload) => {
      const roles = listManagedAgents({ cwd: process.env['XATION_WORKSPACE'] ?? process.cwd() })
      return executeAgentCommand(
        {
          list: () => current().agents(),
          cancel: (id) => current().cancel({ id }),
        },
        roles,
        (payload ?? {}) as AgentCommandRequest,
      )
    },
  },
  async onReady(runtime) {
    sources = runtime.has('tool-hub')
      ? createHubToolSources(runtime.client('tool-hub'))
      : createToolSources([])
    const events = runtime.has('events') ? runtime.client('events') : undefined
    const session = runtime.has('session-router') ? runtime.client('session-router') : undefined

    subagents = createSubagents({
      model: runtime.client('model-router'),
      sources,
      policy: runtime.client('policy-basic'),
      ...(events === undefined ? {} : { events }),
      ...(session === undefined ? {} : { session }),
      workspace: () => process.env['XATION_WORKSPACE'] ?? process.cwd(),
    })

    if (runtime.has('tool-hub')) {
      await attachToHub(
        runtime.client('tool-hub'),
        { name: 'tool-agent', owner: 'tool-agent', binding: runtime.binding() },
        'tool-agent',
      )
    }
    if (runtime.has('command-hub')) {
      await attachToHub(
        runtime.client('command-hub'),
        { owner: 'tool-agent', commands: ['/agents'], binding: runtime.binding() },
        'tool-agent',
      )
    }
  },
})
