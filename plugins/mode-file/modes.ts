import fs from 'node:fs'
import path from 'node:path'

import { xationHome } from '../../sdk/src/index.ts'
import type {
  ModeListResult,
  ModeProfile,
  ModeSource,
  ModeSummary,
  ToolVisibility,
} from './contracts/mode/types.ts'
import { isTrusted } from './trust.ts'

const MODE_NAME = /^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/
const TOOL_VISIBILITIES: readonly ToolVisibility[] = ['all', 'read', 'none']

export const BUILTIN_MODES: readonly ModeProfile[] = [
  {
    name: 'manual',
    label: 'Manual',
    description: '完整工程助手，执行修改/命令/联网前询问确认',
    systemPrompt: '',
    tools: 'all',
    policy: 'manual',
    memory: true,
    isPlan: false,
    source: 'builtin',
  },
  {
    name: 'acceptEdits',
    label: 'Accept Edits',
    description: '完整工程助手，自动放行文件修改，执行命令与联网前询问确认',
    systemPrompt: '',
    tools: 'all',
    policy: 'acceptEdits',
    memory: true,
    isPlan: false,
    source: 'builtin',
  },
  {
    name: 'plan',
    label: 'Plan',
    description: '规划助手，仅暴露只读工具并禁止修改/执行',
    systemPrompt: [
      '你是 Xation 的规划助手。无论底层调用哪个模型，你都以 Xation 的身份回答，不要自称其他厂商的产品。',
      '当前处于规划模式：先理解需求与代码结构，再输出清晰可执行的分步方案与风险点，不要修改文件或执行副作用操作。',
      '',
      '当前工作目录：{{cwd}}',
      '当前模型：{{model}}',
      '',
      '可用工具：',
      '{{tools}}',
    ].join('\n'),
    tools: 'read',
    policy: 'plan',
    memory: true,
    isPlan: true,
    source: 'builtin',
  },
  {
    name: 'auto',
    label: 'Auto',
    description: '完整工程助手，非只读操作交给自动审批',
    systemPrompt: '',
    tools: 'all',
    policy: 'auto',
    memory: true,
    isPlan: false,
    source: 'builtin',
  },
  {
    name: 'chat',
    label: 'Chat',
    description: '纯聊天模式：不暴露工具、不加载项目记忆，简洁自然对话',
    systemPrompt: [
      '你是 Xation 的对话助手。无论底层调用哪个模型，你都以 Xation 的身份回答，不要自称其他厂商的产品。',
      '当前处于纯聊天模式：直接、简洁、自然地回答问题，不要假设用户正在修改代码，也不要尝试调用工具。',
      '',
      '当前模型：{{model}}',
    ].join('\n'),
    tools: 'none',
    policy: 'deny',
    memory: false,
    isPlan: false,
    source: 'builtin',
  },
]

export interface ModeStoreOptions {
  readonly userDir?: string
  readonly workspace?: string
  readonly initialMode?: string
  readonly trusted?: (directory: string) => boolean
  readonly applyPolicy?: (policyMode: string) => Promise<void>
}

export interface ModeStore {
  list(): ModeListResult
  current(): ModeProfile
  set(name: string): Promise<ModeProfile>
  reload(): ModeListResult
  setWorkspace(directory: string): { readonly workspace: string; readonly warnings: readonly string[] }
}

function summarize(profile: ModeProfile): ModeSummary {
  return {
    name: profile.name,
    label: profile.label,
    description: profile.description,
    source: profile.source,
    tools: profile.tools,
    policy: profile.policy,
    memory: profile.memory,
    isPlan: profile.isPlan,
  }
}

function isToolVisibility(value: unknown): value is ToolVisibility {
  return typeof value === 'string' && TOOL_VISIBILITIES.includes(value as ToolVisibility)
}

function parseModeFile(
  file: string,
  source: Exclude<ModeSource, 'builtin'>,
  base: ModeProfile | undefined,
): { readonly profile?: ModeProfile; readonly warning?: string } {
  let raw: unknown
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (error) {
    return {
      warning: `模式文件无法读取或不是合法 JSON：${file}（${error instanceof Error ? error.message : String(error)}）`,
    }
  }

  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { warning: `模式文件必须是 JSON 对象：${file}` }
  }

  const record = raw as Record<string, unknown>
  const fallbackName = path.basename(file, path.extname(file))
  const name = typeof record['name'] === 'string' && record['name'].trim().length > 0
    ? record['name'].trim()
    : fallbackName

  if (!MODE_NAME.test(name)) {
    return { warning: `模式名不合法：${name}（${file}）` }
  }

  const rawTools = record['tools']
  if (rawTools !== undefined && !isToolVisibility(rawTools)) {
    return { warning: `模式 ${name} 的 tools 必须是 all / read / none（${file}）` }
  }
  const tools: ToolVisibility = rawTools ?? base?.tools ?? 'all'

  const rawPolicy = record['policy']
  if (rawPolicy !== undefined && (typeof rawPolicy !== 'string' || rawPolicy.trim().length === 0)) {
    return { warning: `模式 ${name} 的 policy 必须是非空字符串（${file}）` }
  }
  const policy = typeof rawPolicy === 'string' ? rawPolicy.trim() : (base?.policy ?? 'manual')

  const rawMemory = record['memory']
  if (rawMemory !== undefined && typeof rawMemory !== 'boolean') {
    return { warning: `模式 ${name} 的 memory 必须是布尔值（${file}）` }
  }
  const memory = typeof rawMemory === 'boolean' ? rawMemory : (base?.memory ?? true)

  const rawPrompt = record['systemPrompt']
  if (rawPrompt !== undefined && typeof rawPrompt !== 'string') {
    return { warning: `模式 ${name} 的 systemPrompt 必须是字符串（${file}）` }
  }
  const systemPrompt = typeof rawPrompt === 'string' ? rawPrompt : (base?.systemPrompt ?? '')

  const label = typeof record['label'] === 'string' && record['label'].trim().length > 0
    ? record['label'].trim()
    : (base?.label ?? name)
  const description = typeof record['description'] === 'string'
    ? record['description'].trim()
    : (base?.description ?? '')
  const isPlan = typeof record['isPlan'] === 'boolean' ? record['isPlan'] : (base?.isPlan ?? false)

  return {
    profile: {
      name,
      label,
      description,
      systemPrompt,
      tools,
      policy,
      memory,
      isPlan,
      source,
    },
  }
}

function loadDirectory(
  directory: string,
  source: Exclude<ModeSource, 'builtin'>,
  target: Map<string, ModeProfile>,
  warnings: string[],
): void {
  if (!fs.existsSync(directory)) return

  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(directory, { withFileTypes: true })
  } catch (error) {
    warnings.push(
      `无法扫描模式目录 ${directory}：${error instanceof Error ? error.message : String(error)}`,
    )
    return
  }

  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.json')) continue
    const file = path.join(directory, entry.name)
    const fallbackName = path.basename(entry.name, path.extname(entry.name))
    const parsed = parseModeFile(file, source, target.get(fallbackName))
    if (parsed.warning !== undefined) {
      warnings.push(parsed.warning)
      continue
    }
    if (parsed.profile !== undefined) {
      target.set(parsed.profile.name, parsed.profile)
    }
  }
}

export function createModeStore(options: ModeStoreOptions = {}): ModeStore {
  const userDir = options.userDir ?? path.join(xationHome(), 'modes')
  const checkTrusted = options.trusted ?? isTrusted
  let workspace = path.resolve(options.workspace ?? process.env['XATION_WORKSPACE'] ?? process.cwd())
  let registry = new Map<string, ModeProfile>()
  let warnings: string[] = []

  function scan(): void {
    const next = new Map<string, ModeProfile>()
    const nextWarnings: string[] = []

    for (const builtin of BUILTIN_MODES) {
      next.set(builtin.name, builtin)
    }

    loadDirectory(userDir, 'user', next, nextWarnings)

    const projectDir = path.join(workspace, '.xation', 'modes')
    if (fs.existsSync(projectDir)) {
      if (checkTrusted(workspace)) {
        loadDirectory(projectDir, 'project', next, nextWarnings)
      } else {
        nextWarnings.push(`工作区尚未信任，已跳过项目级模式目录：${projectDir}`)
      }
    }

    registry = next
    warnings = nextWarnings
  }

  scan()

  const requested = options.initialMode ?? process.env['XATION_MODE'] ?? 'manual'
  let activeName = registry.has(requested) ? requested : 'manual'

  function activeProfile(): ModeProfile {
    const found = registry.get(activeName)
    if (found !== undefined) return found
    activeName = 'manual'
    return BUILTIN_MODES[0] as ModeProfile
  }

  return {
    list(): ModeListResult {
      return {
        modes: [...registry.values()].map(summarize),
        current: activeProfile().name,
        warnings: [...warnings],
      }
    },

    current(): ModeProfile {
      return activeProfile()
    },

    async set(name: string): Promise<ModeProfile> {
      const target = name.trim()
      const profile = registry.get(target)
      if (profile === undefined) {
        const names = [...registry.keys()].join(' / ')
        throw new Error(`未知模式：${name}。下一步：改用 ${names}，或新增 ~/.xation/modes/${target || 'custom'}.json 后执行 /mode reload`)
      }
      if (options.applyPolicy !== undefined) {
        await options.applyPolicy(profile.policy)
      }
      activeName = profile.name
      return profile
    },

    reload(): ModeListResult {
      scan()
      if (!registry.has(activeName)) {
        activeName = 'manual'
      }
      return {
        modes: [...registry.values()].map(summarize),
        current: activeProfile().name,
        warnings: [...warnings],
      }
    },

    setWorkspace(directory: string) {
      const target = path.resolve(directory)
      if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
        throw new Error(`工作目录不存在：${target}。下一步：确认路径是一个目录`)
      }
      workspace = fs.realpathSync(target)
      scan()
      if (!registry.has(activeName)) {
        activeName = 'manual'
      }
      return { workspace, warnings: [...warnings] }
    },
  }
}
