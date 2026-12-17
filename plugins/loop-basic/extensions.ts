import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { xationHome } from '../../sdk/src/index.ts'

export interface Skill {
  readonly name: string
  readonly description: string
  readonly body: string
}

export interface Command {
  readonly name: string
  readonly description: string
  readonly body: string
}

interface ParsedFile {
  readonly name?: string
  readonly description?: string
  readonly meta: Readonly<Record<string, string>>
  readonly body: string
}

export interface AgentDefinition {
  readonly name: string
  readonly description: string
  readonly body: string
  readonly tools?: readonly string[]
}

function roots(envName: string, sub: string): string[] {
  const configured = process.env[envName]
  if (configured !== undefined && configured.length > 0) {
    return configured.split(path.delimiter).filter((entry) => entry.length > 0)
  }
  return [path.join(xationHome(), sub), path.join(process.cwd(), '.xation', sub)]
}

function parseFile(text: string): ParsedFile {
  if (!text.startsWith('---')) return { meta: {}, body: text.trim() }

  const end = text.indexOf('\n---', 3)
  if (end === -1) return { meta: {}, body: text.trim() }

  const meta: Record<string, string> = {}
  for (const line of text.slice(3, end).split('\n')) {
    const colon = line.indexOf(':')
    if (colon <= 0) continue
    meta[line.slice(0, colon).trim()] = line.slice(colon + 1).trim()
  }

  return {
    ...(meta['name'] === undefined ? {} : { name: meta['name'] }),
    ...(meta['description'] === undefined ? {} : { description: meta['description'] }),
    meta,
    body: text.slice(end + 4).trim(),
  }
}

function readIfExists(file: string): string | null {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch {
    // 文件不存在或被删掉都按“没有这个扩展”处理
    return null
  }
}

function listDirectories(directory: string): string[] {
  try {
    return fs
      .readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => path.join(directory, entry.name))
  } catch {
    // 目录不存在就是没有扩展
    return []
  }
}

export function loadSkills(directories: string[] = roots('XATION_SKILL_DIRS', 'skills')): Skill[] {
  const skills: Skill[] = []

  for (const directory of directories) {
    for (const folder of listDirectories(directory)) {
      const text = readIfExists(path.join(folder, 'SKILL.md'))
      if (text === null) continue

      const parsed = parseFile(text)
      const name = parsed.name ?? path.basename(folder)
      const description = parsed.description ?? parsed.body.split('\n')[0] ?? ''
      skills.push({ name, description, body: parsed.body })
    }
  }

  return skills
}

export function loadCommands(directories: string[] = roots('XATION_COMMAND_DIRS', 'commands')): Command[] {
  const commands: Command[] = []

  for (const directory of directories) {
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(directory, { withFileTypes: true })
    } catch {
      // 命令目录不存在就跳过
      continue
    }

    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.md')) continue
      const text = readIfExists(path.join(directory, entry.name))
      if (text === null) continue

      const parsed = parseFile(text)
      commands.push({
        name: parsed.name ?? path.basename(entry.name, '.md'),
        description: parsed.description ?? '',
        body: parsed.body,
      })
    }
  }

  return commands
}

const GENERAL_AGENT: AgentDefinition = {
  name: 'general',
  description: '通用子代理，可使用当前工作区工具',
  body: [
    '你是一个能使用工具的隔离子代理。',
    '只完成交给你的任务；先查证再行动，不要编造工具结果。',
    '完成后直接给出结论、改了哪些文件、验证结果和遗留问题。',
  ].join('\n'),
}

function agentFile(directory: string, entry: fs.Dirent): string | null {
  if (entry.isFile() && entry.name.endsWith('.md')) {
    return path.join(directory, entry.name)
  }
  if (!entry.isDirectory()) return null
  for (const name of ['AGENT.md', 'agent.md']) {
    const file = path.join(directory, entry.name, name)
    if (fs.existsSync(file)) return file
  }
  return null
}

export function loadAgents(
  directories: string[] = roots('XATION_AGENT_DIRS', 'agents'),
): AgentDefinition[] {
  const agents = new Map<string, AgentDefinition>([[GENERAL_AGENT.name, GENERAL_AGENT]])

  for (const directory of directories) {
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(directory, { withFileTypes: true })
    } catch {
      // 代理目录不存在就继续使用内置通用子代理。
      continue
    }

    for (const entry of entries) {
      const file = agentFile(directory, entry)
      if (file === null) continue
      const text = readIfExists(file)
      if (text === null) continue
      const parsed = parseFile(text)
      const name = parsed.name ?? (entry.isDirectory() ? entry.name : path.basename(entry.name, '.md'))
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(name)) continue
      const tools = (parsed.meta['tools'] ?? '')
        .split(/[,\s]+/)
        .map((item) => item.trim())
        .filter((item) => item.length > 0)
      agents.set(name, {
        name,
        description: parsed.description ?? parsed.body.split('\n')[0] ?? '',
        body: parsed.body,
        ...(tools.length === 0 ? {} : { tools }),
      })
    }
  }

  return [...agents.values()].sort((left, right) => left.name.localeCompare(right.name))
}

export function expandCommand(text: string, commands: Command[] = loadCommands()): string {
  const match = /^\/([a-zA-Z0-9][a-zA-Z0-9_-]*)(?:\s+([\s\S]*))?$/.exec(text.trim())
  if (match === null) return text

  const command = commands.find((entry) => entry.name === match[1])
  if (command === undefined) return text

  const args = match[2] ?? ''
  if (command.body.includes('$ARGUMENTS')) return command.body.replace(/\$ARGUMENTS/g, args)
  return args.length === 0 ? command.body : `${command.body}\n\n${args}`
}

export function loadMemory(
  file: string = process.env['XATION_MEMORY_FILE'] ?? path.join(process.cwd(), 'XATION.md'),
): string {
  return (readIfExists(file) ?? '').trim()
}

export function autoMemoryPath(): string {
  return process.env['XATION_AUTO_MEMORY_FILE'] ?? path.join(xationHome(), 'memory.md')
}

export function loadAutoMemory(file: string = autoMemoryPath()): string {
  return (readIfExists(file) ?? '').slice(-4000).trim()
}

export function appendAutoMemory(note: string, file: string = autoMemoryPath()): boolean {
  if (process.env['XATION_AUTO_MEMORY'] !== '1') return false

  const line = `${new Date().toISOString()}  ${note.replace(/\s+/g, ' ').slice(0, 240)}\n`
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.appendFileSync(file, line, 'utf8')
  return true
}

export function skillToolDescription(skills: readonly Skill[]): string {
  const lines = skills.map((skill) => `- ${skill.name}: ${skill.description}`)
  return `加载一个技能说明。可用技能：\n${lines.join('\n')}`
}
