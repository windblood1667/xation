import fs from 'node:fs'
import path from 'node:path'

import { xationHome } from '../../sdk/src/index.ts'
import { loadAgents } from './extensions.ts'
import type { AgentDefinition } from './extensions.ts'
import { isTrusted } from './trust.ts'

export type AgentScope = 'user' | 'project'

export interface ManagedAgentEntry extends AgentDefinition {
  readonly scope: 'builtin' | AgentScope
  readonly file?: string
}

export interface SaveAgentInput {
  readonly name: string
  readonly description: string
  readonly scope?: AgentScope
  readonly model?: string
  readonly tools?: readonly string[]
  readonly maxSteps?: number
  readonly body?: string
}

export class AgentRegistryError extends Error {
  readonly kind = 'agent-registry'
  constructor(message: string) {
    super(message)
    this.name = 'AgentRegistryError'
  }
}

const VALID_AGENT_NAME = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/

function sanitizeSingleLine(value: string): string {
  return value.replace(/[\x00-\x1f\x7f]/g, ' ').trim()
}

function agentDir(scope: AgentScope, cwd: string, home: string): string {
  return scope === 'user'
    ? path.join(home, 'agents')
    : path.join(path.resolve(cwd), '.xation', 'agents')
}

function resolveAgentPath(name: string, scope: AgentScope, cwd: string, home: string): string {
  const dir = agentDir(scope, cwd, home)
  const file = path.resolve(dir, `${name}.md`)
  const prefix = dir.endsWith(path.sep) ? dir : `${dir}${path.sep}`
  if (!file.startsWith(prefix)) {
    throw new AgentRegistryError(`无效的子代理路径：${name}`)
  }
  return file
}

export function formatAgentMarkdown(input: {
  readonly name: string
  readonly description: string
  readonly model?: string
  readonly tools?: readonly string[]
  readonly maxSteps?: number
  readonly body: string
}): string {
  const lines = [
    '---',
    `name: ${sanitizeSingleLine(input.name)}`,
    `description: ${sanitizeSingleLine(input.description)}`,
  ]
  if (input.model !== undefined && input.model.trim().length > 0) {
    lines.push(`model: ${sanitizeSingleLine(input.model)}`)
  }
  if (input.tools !== undefined && input.tools.length > 0) {
    const cleanTools = input.tools
      .map((tool) => sanitizeSingleLine(tool))
      .filter((tool) => tool.length > 0)
    if (cleanTools.length > 0) lines.push(`tools: ${cleanTools.join(', ')}`)
  }
  if (
    input.maxSteps !== undefined &&
    Number.isFinite(input.maxSteps) &&
    input.maxSteps > 0
  ) {
    lines.push(`maxSteps: ${Math.floor(input.maxSteps)}`)
  }
  lines.push('---', '', input.body.trim(), '')
  return lines.join('\n')
}

export function listManagedAgents(options: {
  readonly cwd?: string
  readonly home?: string
  readonly trusted?: (directory: string) => boolean
} = {}): ManagedAgentEntry[] {
  const cwd = options.cwd ?? process.cwd()
  const home = options.home ?? xationHome()
  const trusted = options.trusted ?? isTrusted
  const userDir = agentDir('user', cwd, home)
  const projectDir = agentDir('project', cwd, home)
  const projectAllowed = trusted(cwd)
  const dirs = projectAllowed ? [userDir, projectDir] : [userDir]
  const loaded = loadAgents(dirs, trusted)
  return loaded.map((agent) => {
    if (agent.name === 'general') {
      return { ...agent, scope: 'builtin' as const }
    }
    const projectFile = path.join(projectDir, `${agent.name}.md`)
    if (projectAllowed && fs.existsSync(projectFile)) {
      return { ...agent, scope: 'project' as const, file: projectFile }
    }
    const userFile = path.join(userDir, `${agent.name}.md`)
    if (fs.existsSync(userFile)) {
      return { ...agent, scope: 'user' as const, file: userFile }
    }
    return { ...agent, scope: 'user' as const }
  })
}

export function saveAgentDefinition(
  input: SaveAgentInput,
  options: {
    readonly cwd?: string
    readonly home?: string
    readonly trusted?: (directory: string) => boolean
    readonly mode?: 'create' | 'update'
  } = {},
): ManagedAgentEntry {
  const name = input.name.trim()
  if (!VALID_AGENT_NAME.test(name)) {
    throw new AgentRegistryError(
      `子代理名称不合法：${name}（只能包含字母、数字、- 和 _，且以字母或数字开头）`,
    )
  }
  if (name === 'general') {
    throw new AgentRegistryError('不能覆盖内置子代理 general')
  }
  const description = sanitizeSingleLine(input.description)
  if (description.length === 0) {
    throw new AgentRegistryError('子代理简介不能为空')
  }
  const scope: AgentScope = input.scope ?? 'user'
  const cwd = options.cwd ?? process.cwd()
  const home = options.home ?? xationHome()
  const trusted = options.trusted ?? isTrusted
  if (scope === 'project' && !trusted(cwd)) {
    throw new AgentRegistryError('当前工作区尚未信任，不能写入项目级子代理定义')
  }
  const file = resolveAgentPath(name, scope, cwd, home)
  const exists = fs.existsSync(file)
  if (options.mode === 'create' && exists) {
    throw new AgentRegistryError(`子代理已存在：${name}（可用 update 修改）`)
  }
  if (options.mode === 'update' && !exists) {
    throw new AgentRegistryError(`找不到要修改的子代理：${name}`)
  }
  const body =
    input.body !== undefined && input.body.trim().length > 0
      ? input.body.trim()
      : `你是命名子代理 ${name}：${description}\n先查证再行动，完成后直接给出结论、改动和验证结果。`
  const markdown = formatAgentMarkdown({
    name,
    description,
    ...(input.model === undefined ? {} : { model: input.model }),
    ...(input.tools === undefined ? {} : { tools: input.tools }),
    ...(input.maxSteps === undefined ? {} : { maxSteps: input.maxSteps }),
    body,
  })
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temp = `${file}.tmp-${process.pid}-${Date.now()}`
  fs.writeFileSync(temp, markdown, 'utf8')
  fs.renameSync(temp, file)
  return {
    name,
    description,
    body,
    ...(input.model === undefined ? {} : { model: sanitizeSingleLine(input.model) }),
    ...(input.tools === undefined ? {} : { tools: input.tools.map(sanitizeSingleLine).filter((t) => t.length > 0) }),
    ...(input.maxSteps === undefined ? {} : { maxSteps: Math.floor(input.maxSteps) }),
    scope,
    file,
  }
}

export function deleteAgentDefinition(
  nameRaw: string,
  scope: AgentScope = 'user',
  options: {
    readonly cwd?: string
    readonly home?: string
    readonly trusted?: (directory: string) => boolean
  } = {},
): { readonly deleted: string; readonly scope: AgentScope; readonly file: string } {
  const name = nameRaw.trim()
  if (!VALID_AGENT_NAME.test(name)) {
    throw new AgentRegistryError(`子代理名称不合法：${name}`)
  }
  if (name === 'general') {
    throw new AgentRegistryError('不能删除内置子代理 general')
  }
  const cwd = options.cwd ?? process.cwd()
  const home = options.home ?? xationHome()
  const trusted = options.trusted ?? isTrusted
  if (scope === 'project' && !trusted(cwd)) {
    throw new AgentRegistryError('当前工作区尚未信任，不能删除项目级子代理定义')
  }
  const file = resolveAgentPath(name, scope, cwd, home)
  if (!fs.existsSync(file)) {
    throw new AgentRegistryError(`找不到子代理：${name}（作用域：${scope}）`)
  }
  fs.unlinkSync(file)
  return { deleted: name, scope, file }
}
