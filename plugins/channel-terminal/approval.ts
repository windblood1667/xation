import type { TuiLanguage } from '../../tui/src/index.ts'
import { terminalCopy } from './copy.ts'
import type { TerminalCopy } from './copy.ts'

export interface ApprovalRequest {
  readonly id: string
  readonly tool: string
  readonly kind: string
  readonly args: unknown
  readonly reason: string
}

export interface ApprovalPrompt {
  readonly question: string
  readonly options: readonly string[]
  readonly values: readonly string[]
}

function sanitize(text: string, keepNewlines: boolean): string {
  const pattern = keepNewlines
    ? /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g
    : /[\u0000-\u001f\u007f-\u009f]/g
  return text.replace(pattern, ' ')
}

function displayArgs(args: unknown, copy: TerminalCopy): string {
  try {
    return sanitize(JSON.stringify(args, null, 2) ?? 'null', true)
  } catch {
    // 参数只用于界面展示；循环引用等异常不能阻止审批流程
    return copy.approval.argsUnavailable
  }
}

export interface ApprovalPreviewContext {
  readonly cwd?: string
  readonly mode?: string
  readonly model?: string
  readonly effort?: string | null
  readonly contextPct?: number | null
  readonly sessionTokens?: number
  readonly currentTui?: Readonly<Record<string, unknown>>
  readonly currentSettings?: Readonly<Record<string, string>>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function previewStatusLine(
  changes: Record<string, unknown>,
  context: ApprovalPreviewContext,
): string {
  const allowed = new Set(['cwd', 'context', 'effort', 'tokens', 'model'])
  const current = isRecord(context.currentTui?.['statusLine'])
    ? context.currentTui['statusLine']
    : {}
  const rawItems = Array.isArray(changes['items'])
    ? changes['items']
    : Array.isArray(current['items'])
      ? current['items']
      : ['cwd', 'context', 'effort', 'tokens', 'model']
  const items = rawItems.filter((item): item is string => typeof item === 'string' && allowed.has(item))
  const sep =
    typeof changes['separator'] === 'string'
      ? sanitize(changes['separator'], false)
      : typeof current['separator'] === 'string'
        ? sanitize(current['separator'], false)
        : ' · '
  const showMode =
    typeof changes['showMode'] === 'boolean'
      ? changes['showMode']
      : typeof current['showMode'] === 'boolean'
        ? current['showMode']
        : true

  const parts: string[] = []
  for (const key of items) {
    if (key === 'cwd') parts.push(context.cwd || '~/workspace')
    else if (key === 'context') parts.push(`ctx ${context.contextPct ?? 24}%`)
    else if (key === 'effort') parts.push(context.effort ?? 'medium')
    else if (key === 'tokens') parts.push(`${context.sessionTokens ?? 1280} tok`)
    else if (key === 'model') parts.push(context.model || 'model')
  }
  const left = showMode ? (context.mode || 'manual') : ''
  const right = parts.join(sep)
  if (left.length > 0 && right.length > 0) return `  ${left}    ${right}`
  if (left.length > 0) return `  ${left}`
  return `  ${right || '(empty)'}`
}

function previewTheme(changes: Record<string, unknown>): string {
  const name = typeof changes['name'] === 'string' ? sanitize(changes['name'], false) : 'custom'
  const lines = [`  theme: ${name}`]
  if (typeof changes['palette'] === 'string') {
    lines.push(`  palette: ${sanitize(changes['palette'], false)}`)
  }
  if (isRecord(changes['colors'])) {
    const entries = Object.entries(changes['colors']).slice(0, 8)
    for (const [key, value] of entries) {
      lines.push(`  ${sanitize(key, false)}: ${sanitize(String(value), false)}`)
    }
    const extra = Object.keys(changes['colors']).length - entries.length
    if (extra > 0) lines.push(`  … (+${extra} more colors)`)
  }
  if (changes['root'] !== undefined) {
    lines.push('  layout: custom root updated')
  }
  if (changes['activate'] === true) {
    lines.push('  activate: yes (switch immediately)')
  }
  return lines.join('\n')
}

function previewDiff(
  changes: Record<string, unknown>,
  current: Readonly<Record<string, unknown>>,
): string {
  const lines: string[] = []
  for (const [key, nextVal] of Object.entries(changes).slice(0, 10)) {
    const prevVal = current[key]
    const prevText = prevVal === undefined ? '(default)' : sanitize(JSON.stringify(prevVal), false)
    const nextText = sanitize(JSON.stringify(nextVal), false)
    lines.push(`  ${sanitize(key, false)}: ${prevText} → ${nextText}`)
  }
  const extra = Object.keys(changes).length - 10
  if (extra > 0) lines.push(`  … (+${extra} more)`)
  return lines.join('\n') || '  (no changes)'
}

function buildPreviewApproval(
  request: ApprovalRequest,
  language: TuiLanguage,
  context: ApprovalPreviewContext,
): ApprovalPrompt | null {
  const args = isRecord(request.args) ? request.args : null
  if (args === null) return null
  const reason = sanitize(
    typeof args['reason'] === 'string' && args['reason'].trim().length > 0
      ? args['reason']
      : request.reason,
    false,
  )

  const zh = language === 'zh-CN'
  let label = ''
  let preview = ''

  if (request.tool === 'config_configure') {
    const target = typeof args['target'] === 'string' ? args['target'] : ''
    const changes = isRecord(args['changes']) ? args['changes'] : {}
    if (target === 'statusline') {
      label = zh ? '状态栏' : 'status line'
      preview = previewStatusLine(changes, context)
    } else if (target === 'theme') {
      label = zh ? '主题' : 'theme'
      preview = previewTheme(changes)
    } else if (target === 'tui') {
      label = zh ? '界面配置' : 'interface settings'
      preview = previewDiff(changes, context.currentTui ?? {})
    } else if (target === 'settings') {
      label = zh ? '设置' : 'settings'
      preview = previewDiff(changes, context.currentSettings ?? {})
    } else {
      return null
    }
  } else if (request.tool === 'config_rollback') {
    label = zh ? '回滚配置' : 'configuration rollback'
    const backupId = typeof args['backupId'] === 'string' && args['backupId'].trim().length > 0
      ? sanitize(args['backupId'].trim(), false)
      : zh ? '最近一次备份' : 'latest backup'
    preview = `  restore: ${backupId}`
  } else if (request.tool === 'plugin_manage') {
    const action = typeof args['action'] === 'string' ? args['action'] : 'manage'
    const target = typeof args['name'] === 'string'
      ? sanitize(args['name'], false)
      : typeof args['source'] === 'string'
        ? sanitize(args['source'], false)
        : '(unspecified)'
    label = zh ? `插件（${action}）` : `plugin (${action})`
    preview = `  action: ${action}\n  target: ${target}`
  } else {
    return null
  }

  const title = zh
    ? `Xation 准备将你的 **${label}** 调整为以下预览，是否批准？`
    : `Xation is going to configure your **${label}** to this preview. Approve?`
  const reasonLine = zh ? `原因：${reason}` : `Reason: ${reason}`

  return {
    question: `${title}\n\n${reasonLine}\n\n${preview}`,
    options: zh
      ? ['可以，就这样应用', '再改一下', '拒绝']
      : ["Yes, it's good", 'Change something of it', 'No, refuse'],
    values: ['allow', 'change', 'deny'],
  }
}

function extractArgReason(args: unknown): string | null {
  if (args === null || typeof args !== 'object' || Array.isArray(args)) return null
  const raw = (args as Record<string, unknown>)['reason']
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  return trimmed.length > 0 ? trimmed : null
}

export function extractCommandHeader(args: unknown): string {
  if (args === null || typeof args !== 'object' || Array.isArray(args)) return ''
  const record = args as Record<string, unknown>
  let raw = ''
  if (typeof record['command'] === 'string') {
    const rest = Array.isArray(record['args'])
      ? record['args'].filter((item): item is string => typeof item === 'string').join(' ')
      : ''
    raw = rest.length > 0 ? `${record['command']} ${rest}` : record['command']
  } else if (typeof record['cmd'] === 'string') raw = record['cmd']
  else if (typeof record['program'] === 'string') {
    const rest = Array.isArray(record['args'])
      ? record['args'].filter((item): item is string => typeof item === 'string').join(' ')
      : ''
    raw = rest.length > 0 ? `${record['program']} ${rest}` : record['program']
  }
  const clean = sanitize(raw, false).trim()
  if (clean.length === 0) return ''
  const tokens = clean.split(/\s+/).filter((t) => t.length > 0)
  const head = tokens[0] ?? ''
  if (tokens.length >= 2 && /^(git|npm|pnpm|yarn|cargo|go|docker|kubectl|python|python3|node)$/i.test(head)) {
    return `${head} ${tokens[1]}`
  }
  return head
}

export function permanentRulePattern(request: ApprovalRequest): string {
  const header = extractCommandHeader(request.args)
  if (request.kind === 'execute' && header.length > 0) {
    return `${request.tool}:${header}*`
  }
  return request.tool
}

export function permanentAllowLabel(request: ApprovalRequest, language: TuiLanguage = 'en'): string {
  const header = extractCommandHeader(request.args) || request.tool
  return language === 'zh-CN'
    ? `是，且不再询问 \`${header}\``
    : `Yes and don't ask me again for \`${header}\``
}

export function permanentAllowConfirmLabel(language: TuiLanguage = 'en'): string {
  return language === 'zh-CN'
    ? '确定？再按一次 Enter 继续'
    : 'Sure? Enter again to proceed'
}

export function approvalPrompt(
  request: ApprovalRequest,
  language: TuiLanguage = 'en',
  context: ApprovalPreviewContext = {},
): ApprovalPrompt {
  const preview = buildPreviewApproval(request, language, context)
  if (preview !== null) return preview

  const copy = terminalCopy(language)
  const args = displayArgs(request.args, copy)
  const argLines = args.split('\n')
  const lineLimited =
    argLines.length > 12 ? `${argLines.slice(0, 12).join('\n')}\n…` : args
  const clipped =
    lineLimited.length > 1600 ? `${lineLimited.slice(0, 1600)}\n…` : lineLimited
  const argReason = extractArgReason(request.args)
  const reason = sanitize(argReason ?? request.reason, false)
  const title = copy.approval.question(request.tool, request.kind)
  const reasonLabel = copy.approval.reason
  const argsLabel = copy.approval.args
  const separator = copy.approval.separator

  return {
    question: `${title}\n${reasonLabel}${separator}${reason}\n${argsLabel}${separator}\n${clipped}\n${copy.approval.feedbackHint}`,
    options: [
      copy.approval.allowOnce,
      request.kind === 'execute'
        ? copy.approval.allowCallSession
        : copy.approval.allowToolSession,
      permanentAllowLabel(request, language),
      copy.approval.deny,
    ],
    values: ['allow', 'allow-session', 'allow-always', 'deny'],
  }
}
