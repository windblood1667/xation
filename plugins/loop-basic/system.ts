import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { xationHome } from '../../sdk/src/index.ts'

export interface SystemTool {
  readonly name: string
  readonly description: string
}

export interface SystemContext {
  readonly cwd: string
  readonly model: string
  readonly tools: readonly SystemTool[]
}

const FALLBACK = [
  '你是 Xation 的终端助手。无论底层调用哪个模型，你都以 Xation 的身份回答，不要自称其他厂商的产品。',
  '',
  '当前工作目录：{{cwd}}',
  '当前模型：{{model}}',
  '',
  '可用工具：',
  '{{tools}}',
  '',
  '用户消息中以 `<voice>...</voice>` 包裹的内容全部来自语音输入转写，可能包含错别字或误识，请结合上下文理解。',
].join('\n')

function defaultFile(): string {
  return fileURLToPath(new URL('./system.default.md', import.meta.url))
}

export function workspaceDir(): string {
  return path.resolve(process.env['XATION_WORKSPACE'] ?? process.cwd())
}

export function systemFile(): string | null {
  const explicit = process.env['XATION_SYSTEM_FILE']
  if (explicit !== undefined && explicit.length > 0) return explicit

  const project = path.join(workspaceDir(), '.xation', 'system.md')
  if (fs.existsSync(project)) return project

  const home = path.join(xationHome(), 'system.md')
  if (fs.existsSync(home)) return home

  return null
}

function parseTemplate(text: string, file: string): string {
  if (!file.toLowerCase().endsWith('.json')) return text

  try {
    const parsed = JSON.parse(text) as { prompt?: unknown }
    return typeof parsed.prompt === 'string' ? parsed.prompt : text
  } catch {
    // 坏 JSON 不能让整轮对话失败；回退默认提示，用户仍能继续工作
    return FALLBACK
  }
}

export function loadSystemTemplate(file: string | null = systemFile()): string {
  if (file === null) {
    try {
      return fs.readFileSync(defaultFile(), 'utf8')
    } catch {
      // 打包漏了默认模板时仍要有可用身份提示，不能退回完全没有系统提示
      return FALLBACK
    }
  }

  try {
    return parseTemplate(fs.readFileSync(file, 'utf8'), file)
  } catch {
    // 用户显式指定的文件被删掉时回退默认模板，避免整轮对话失败
    return FALLBACK
  }
}

export function renderSystemPrompt(template: string, context: SystemContext): string {
  const tools =
    context.tools.length === 0
      ? '（无）'
      : context.tools
          .map((tool) => `- ${tool.name}：${tool.description.trim().slice(0, 120)}`)
          .join('\n')

  return template
    .replace(/{{cwd}}/g, () => context.cwd)
    .replace(/{{model}}/g, () => context.model)
    .replace(/{{tools}}/g, () => tools)
    .trim()
}

export function buildSystemPrompt(
  context: SystemContext,
  file: string | null = systemFile(),
): string {
  return renderSystemPrompt(loadSystemTemplate(file), context)
}
